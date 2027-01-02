// The background loop. Everything it knows is in SQLite and is checked against the apps before it acts, so a
// restart or a lost webhook changes nothing. Three parts, none of which overlaps itself:
//   progress and removals, every 5 seconds   reads qBittorrent, finds dead torrents, removes them
//   reconcile, every 30 seconds              reads the apps' queue, history and files, and Plex
//   searches, one at a time beside those     they take minutes and must not hold up the rest
import { audit } from '../audit.ts'
import { HttpError } from '../apps/http.ts'
import { plexHas, plexScan } from '../apps/plex.ts'
import { qbit } from '../apps/qbit.ts'
import { db } from '../db.ts'
import { env } from '../env.ts'
import { endManual, fileVideo, manualStep, refusal } from '../manual/import.ts'
import { sweepUploads } from '../manual/uploads.ts'
import { openProblem, resolveProblemsOf } from '../problems.ts'
import { bookMagnetStuck, bookMoves, bookOf, bookSearches, reconcileBooks } from './books.ts'
import { comicRound } from './comics.ts'
import { dropEdition, isEdition, reconcileEditions } from './editions.ts'
import { mangaRound } from './manga.ts'
import { syncHistory } from './history.ts'
import { fillShownAs } from './openin.ts'
import { reconcilePodcasts } from './podcasts.ts'
import { syncWatchlists } from './watchlists.ts'
import {
  appName, blocklist, deleteTorrents, ensureAdded, filesOf, type HistoryItem, importAgain, type Media, type QueueItem, readEpisodes, readHistory, transfer,
  readMedia, readQueue, readReleases, readShows, readTorrents, refreshQueue, sendRelease,
} from './media.ts'
import {
  backoff, backoffRanOut, CATEGORY, commonestReasons, deadReason, ERROR_BACKOFF, GONE_AFTER, GRAB_TIMEOUT, hasMetadata, importStep, isBook, isSpecial, type Item, markTried,
  MAX_FAILED_SEARCHES, MAX_PLEX_TRIES, MAX_REFUSALS, newSeasons, type Phase, phaseOf, pickRelease, PLEX_WAIT, QUEUE_WAIT, type Release, SEARCH_BACKOFF, watch, limitReached, wrongLength,
} from './rules.ts'
import {
  addSeasons, albumsOf, attempt, checkSoon, closeStep, counts, type Download, download, downloadsOf, endDownloadStep, finished, isLive, isLocked, itemsOf, lock, logMoment, openStep, openStepOf, patchStep, type RequestDbRow,
  requestRow, seasonsOf, shared, updateDownload, updateRequest,
} from './store.ts'

export { checkSoon }

const TICK = 5_000
const RECONCILE_EVERY = 30_000
const SAMPLE_EVERY = 60_000
const NEW_SEASONS_EVERY = 60 * 60_000
const HISTORY_EVERY = 10 * 60_000
const HISTORY_RETRY = 60_000 // after a restart Tautulli is not up yet
const WATCHLISTS_EVERY = 60 * 60_000

export function startRequests(): void {
  const state = shared()
  if (state.started) return
  state.started = true
  const run = async () => {
    await attempt('start', async () => recover())
    for (;;) {
      await attempt('loop', tick)
      void attempt('searches', searches)
      void attempt('music searches', musicSearches)
      void attempt('book searches', bookSearches)
      void attempt('manga', mangaRound)
      void attempt('comics', comicRound)
      if (Date.now() >= state.historyAt) {
        state.historyAt = Date.now() + HISTORY_EVERY
        void attempt('watch history', () => syncHistory().catch((error) => { state.historyAt = Date.now() + HISTORY_RETRY; throw error }))
      }
      // not while one runs: a list linked meanwhile asks to be read at once
      if (!state.readingWatchlists && Date.now() >= state.watchlistsAt) {
        state.watchlistsAt = Date.now() + WATCHLISTS_EVERY
        void attempt('watchlists', syncWatchlists)
      }
      await new Promise<void>((ok) => void setTimeout(ok, TICK).unref())
    }
  }
  void run()
}

/** What a stop in the middle leaves behind: searches that will not finish, and a Remove to click again. */
export function recover(): void {
  db().prepare("UPDATE request_steps SET ended_at = ?, detail = json_set(detail, '$.interrupted', json('true')) WHERE kind = 'search' AND ended_at IS NULL").run(Date.now())
  db().prepare('UPDATE requests SET removing = 0').run()
}

export async function tick(): Promise<void> {
  await attempt('qBittorrent progress', progress)
  await removals()
  const state = shared()
  if (Date.now() < state.reconcileAt) return
  state.reconcileAt = Date.now() + RECONCILE_EVERY
  await attempt('new seasons', followShows)
  await reconcile()
  await attempt('LazyLibrarian', reconcileBooks)
  await attempt('Editions', reconcileEditions)
  await attempt('podcasts', reconcilePodcasts)
  await attempt('Open in links', fillShownAs)
  // day-old leftovers: an hour more makes no difference, and each look walks the upload folders
  if (Date.now() >= (state.sweepAt ?? 0)) {
    state.sweepAt = Date.now() + 3_600_000
    await attempt('old uploads', sweepUploads)
  }
}

/** Radarr's and Sonarr's webhook. It only says that something happened: what happened is read from the app. */
export function appEvent(payload: { eventType?: string; instanceName?: string; message?: string; level?: string }): void {
  const { eventType, instanceName, message, level } = payload
  if (eventType === 'Health' || eventType === 'HealthRestored') {
    audit('arrmy', eventType === 'Health' ? 'An app reports a health problem' : 'An app reports a health problem as solved',
      { app: String(instanceName).slice(0, 50), level: String(level).slice(0, 20), message: String(message).slice(0, 500) })
  }
  checkSoon()
}

// --- Downloads: progress

export async function progress(): Promise<void> {
  const rows = db().prepare(`SELECT d.*, r.media_type FROM downloads d JOIN requests r ON r.id = d.request_id
    WHERE d.state = 'active' AND d.protocol = 'torrent' AND d.hash IS NOT NULL AND r.removing = 0`).all() as (Download & { media_type: RequestDbRow['media_type'] })[]
  if (!rows.length) return
  const info = await transfer(), connected = info.connection_status !== 'disconnected', starved = limitReached(info)
  const torrents = new Map((await readTorrents(rows.map((d) => d.hash!))).map((t) => [t.hash.toUpperCase(), t]))
  const now = Date.now()
  // one commit for all the torrents, not a few for each, every 5 seconds; COMMIT also after a failure, which keeps what was written
  db().exec('BEGIN IMMEDIATE')
  try {
    for (const d of rows) {
      // a torrent the Admin pointed at counts in whatever category it is
      const t = torrents.get(d.hash!), category = d.manual && t ? t.category : CATEGORY[d.media_type]
      if (!t) {
        updateDownload(d.id, { absent_since: d.absent_since ?? now, eta: null })
        continue
      }
      const { idleMs, moved } = watch(d, t, category, connected, now, starved)
      updateDownload(d.id, {
        absent_since: null, seen_at: now, torrent_state: t.state, has_metadata: Number(hasMetadata(t)), bytes: t.downloaded, progress: t.progress, eta: t.eta ?? null,
        idle_ms: idleMs, seeders: t.num_seeds, best_seeders: Math.max(d.best_seeders, t.num_seeds), best_peers: Math.max(d.best_peers, t.num_leechs),
        ...(moved && { moved_at: now }), ...(t.size > 0 && { size: t.size }), ...(d.manual && t.name && { title: t.name }),
      })
      if (isBook(d.media_type)) { if (moved && t.downloaded > d.bytes) bookMoves(d) }
      else if (moved && t.downloaded > d.bytes) {
        resolveProblemsOf(d.request_id, 'A new download is moving', { openedBy: d.grabbed_at })
        if (d.manual) resolveProblemsOf(d.request_id, 'It moves again', { kind: 'download-stuck' })
      }
      if (d.finished_at === null) {
        const last = db().prepare('SELECT max(at) at FROM download_samples WHERE download_id = ?').get(d.id)?.at as number | null
        if (now - (last ?? 0) >= SAMPLE_EVERY) {
          db().prepare('INSERT INTO download_samples VALUES (?, ?, ?, ?, ?)').run(d.id, now, t.dlspeed, t.num_seeds, t.num_leechs)
        }
        // an Edition goes by its own files, which reconcileEditions reads; one that waits stopped for its files to be chosen is not left waiting
        if (isBook(d.media_type) && isEdition(d)) { if (t.progress >= 1 || (hasMetadata(t) && d.files === null)) checkSoon() }
        else if (t.progress >= 1) finished(d.id, now, isBook(d.media_type) ? bookOf(d) : '')
      }
      // LazyLibrarian swaps a dead book download itself, and Arrmy never removes one, except of an Edition
      const dead = isBook(d.media_type) && !d.manual && !isEdition(d) ? undefined : deadReason(t, category, idleMs)
      if (dead && d.manual) magnetStuck(d, dead)
      else if (dead) remove(d, dead)
    }
  } finally {
    db().exec('COMMIT')
  }
}

/** The Admin's own magnet is never swapped or deleted: the Problem says so, and he decides. */
function magnetStuck(d: Download, why: string) {
  const r = requestRow(d.request_id)!, summary = `The magnet the Admin added for ${r.title} is not moving`
  const detail = { why, hash: d.hash, note: 'Arrmy leaves it alone and searches for nothing else meanwhile. Remove it in qBittorrent to have Arrmy search again.' }
  if (isBook(r.media_type)) bookMagnetStuck(d, summary, detail)
  else openProblem('download-stuck', summary, detail, r.id)
}

/** Marks a download to be blocklisted and swapped; removals() does it. Never one the Admin gave himself. */
export const remove = (d: Download, reason: string, forced = false) => {
  if (!d.manual) updateDownload(d.id, { state: 'removing', reason, removing_at: Date.now(), forced: Number(forced) })
}

// --- Downloads: removing dead ones

export async function removals(): Promise<void> {
  const rows = db().prepare(`SELECT d.id, d.request_id FROM downloads d JOIN requests r ON r.id = d.request_id
    WHERE d.state = 'removing' AND r.removing = 0`).all() as { id: number; request_id: number }[]
  for (const { id, request_id } of rows) {
    if (!isLocked(request_id)) await attempt(`removing download ${id}`, () => lock(request_id, () => removal(id)))
  }
}

/**
 * One step of a removal, repeated every tick until the download is in neither the app's queue nor, unless it is
 * complete, qBittorrent. Only then is it dead and the next one searched, so a restart in between repeats nothing.
 */
async function removal(id: number): Promise<void> {
  const d = download(id)
  const r = d && requestRow(d.request_id)
  if (!r || r.removing || d.state !== 'removing') return
  if (isBook(r.media_type)) return dropEdition(d)
  const queued = (await readQueue(r.media_type)).find((q) => q.hash === d.hash)
  const torrent = d.protocol === 'torrent' ? (await readTorrents([d.hash!]))[0] : undefined
  // Read again right before acting: it may have come back to life, finished or been paused meanwhile.
  if (torrent && !d.forced && !d.blocklisted && (torrent.downloaded !== d.bytes || !deadReason(torrent, CATEGORY[r.media_type], d.idle_ms))) {
    updateDownload(id, { state: 'active', reason: null, removing_at: null })
    return
  }
  // a complete torrent is never deleted here, only blocklisted: it keeps seeding
  const complete = torrent ? torrent.progress >= 1 : queued?.status === 'completed'
  if (queued) {
    await blocklist(r.media_type, queued.id, !complete)
    updateDownload(id, { blocklisted: 1 })
    return
  }
  if (torrent && !complete) {
    if (!d.blocklisted && Date.now() - d.removing_at! < QUEUE_WAIT) await refreshQueue(r.media_type)
    else if (torrent.category === CATEGORY[r.media_type]) await deleteTorrents([torrent])
    else died(d) // someone moved it to a category of their own: theirs now
    return
  }
  died(d)
}

function died(d: Download) {
  const now = Date.now()
  updateDownload(d.id, { state: 'dead', ended_at: now })
  endDownloadStep(d, now)
  closeStep(d.request_id, 'import', {}, d.id)
  logMoment(d.request_id, 'swap', d.manual ? 'The magnet was removed from qBittorrent, trying another' : d.forced ? 'Swapped for another release' : d.has_metadata ? 'The download stopped moving, trying another' : 'The download never started, trying another',
    { release: d.title, indexer: d.indexer, reason: d.reason, blocklisted: !!d.blocklisted, ...(!d.blocklisted && !d.manual && { note: `It was not in the app's queue, so the app did not blocklist it. Arrmy will not pick it again.` }) },
    d.removing_at ?? now)
  updateRequest(d.request_id, { next_search_at: 0 })
  checkSoon()
}

// --- New seasons of the shows that are followed

/** Hourly: one call for all shows, and one more for each that lists a season its Request lacks. */
async function followShows(): Promise<void> {
  const state = shared()
  if (Date.now() < state.newSeasonsAt) return
  const rows = db().prepare("SELECT * FROM requests WHERE media_type = 'tv' AND follow = 1 AND removing = 0").all() as RequestDbRow[]
  if (!rows.length) return
  const shows = new Map((await readShows()).map((s) => [s.tvdbId, s]))
  state.newSeasonsAt = Date.now() + NEW_SEASONS_EVERY
  for (const row of rows) {
    const { id } = row, show = shows.get(row.external_id), had = seasonsOf(row)!
    if (!show?.seasons.some((s) => s.seasonNumber > 0 && !had.includes(s.seasonNumber))) continue
    await attempt(`new seasons of request ${id}`, () => lock(id, async () => {
      const episodes = await readEpisodes(show.id)
      const r = requestRow(id) // read again: someone may have added seasons, or the Admin stopped it, meanwhile
      if (!r || r.removing || r.follow !== 1) return
      const added = newSeasons(episodes, seasonsOf(r)!, Date.now())
      if (added.length) addSeasons(r, added, `Season${added.length === 1 ? '' : 's'} ${added.join(', ')} came out and ${added.length === 1 ? 'was' : 'were'} added`)
    }))
  }
}

// --- Reconcile: what the apps say

export async function reconcile(): Promise<void> {
  // not added yet: that is the search's first step
  const ids = new Set(db().prepare(`SELECT id FROM requests r WHERE added = 1 AND media_type IN ('movie', 'tv', 'music') AND (available_at IS NULL OR next_search_at IS NOT NULL
    OR EXISTS (SELECT 1 FROM downloads WHERE request_id = r.id AND state IN ('grabbing', 'active', 'removing')))`).all().map((r) => r.id as number))
  // an app's queue is read once for the round, not once for each of its Requests
  const queues = new Map<string, ReturnType<typeof readQueue>>()
  // an answer that failed is not kept: the next Request of the round asks again
  const queueOf = (type: RequestDbRow['media_type']) => queues.get(type) ?? queues.set(type, readQueue(type).catch((error) => { queues.delete(type); throw error })).get(type)!
  // downloads the apps started by themselves for Available Requests: upgrades and new episodes
  for (const type of ['movie', 'tv', 'music'] as const) {
    if (!db().prepare('SELECT 1 FROM requests WHERE media_type = ? AND available_at IS NOT NULL').get(type)) continue
    await attempt(`${appName(type)} queue`, async () => {
      // a season pack is one line for each episode, all of the same show
      for (const appId of new Set((await queueOf(type)).map((q) => q.appId))) {
        const row = db().prepare('SELECT id FROM requests WHERE media_type = ? AND app_id = ?').get(type, appId)
        if (row) ids.add(row.id as number)
      }
    })
  }
  const down = new Set<string>()
  for (const id of ids) {
    const type = requestRow(id)?.media_type
    if (!type || down.has(type) || isLocked(id)) continue // locked: it is being worked on, the next round is 30 seconds away
    let seen: Seen | null = null
    await attempt(`request ${id}`, () => lock(id, async () => {
      seen = await look(id, queueOf).catch((error) => {
        if (!(error instanceof HttpError)) down.add(type) // not answering: don't wait for it again for every Request
        throw error
      })
    }))
    const { phase, media } = (seen ?? {}) as Partial<Seen>
    if (phase === 'imported' && media) await attempt(`Plex for request ${id}`, () => lock(id, () => inPlex(id, media)))
  }
}

type Seen = { media: Media; phase: Phase; uncovered: Item[] }

/**
 * Reads everything the app says of a Request and brings its rows and log up to date. Call it inside lock().
 * Null when the Request is gone or the app doesn't have the title (yet).
 */
async function look(id: number, queueOf: (type: RequestDbRow['media_type']) => ReturnType<typeof readQueue> = readQueue): Promise<Seen | null> {
  const r = requestRow(id)
  if (!r || r.removing) return null
  const media = await readMedia(r)
  if (!media) {
    if (r.available_at === null) updateRequest(id, { phase: 'missing' })
    return null
  }
  const ours = new Set(media.items.map((i) => i.id))
  const queue = (await queueOf(r.media_type)).filter((q) => ours.has(q.itemId))
  if (r.app_id !== media.appId) updateRequest(id, { app_id: media.appId })
  if (media.albums) {
    // read again: more albums may have been asked for meanwhile
    const read = new Map(media.albums.map((a) => [a.mbid, a]))
    updateRequest(id, { albums: JSON.stringify(albumsOf(requestRow(id)!).map((a) => read.get(a.mbid) ?? a)) })
  }
  const live = () => downloadsOf(id).filter(isLive)
  if (live().length || queue.length) {
    const history = await readHistory(r.media_type, media.appId)
    confirmGrabs(live(), history)
    adopt(id, queue, history)
    for (const d of live()) {
      if (d.state !== 'active') continue
      if (d.manual) await followManual(r, d, media)
      else await follow(r, d, queue.filter((q) => q.hash === d.hash), history)
    }
  }

  let { phase, uncovered, releasesOn } = phaseOf(media.items, new Set(live().flatMap(itemsOf)), r.empty_searches)
  // a show is Available without the episodes still to come, but chosen albums all have to be in
  const later = r.media_type === 'music' && phase === 'imported' ? media.items.filter((i) => !i.hasFile) : []
  if (later.length) [phase, releasesOn] = ['unreleased', later.flatMap((i) => i.airsOn ?? []).sort()[0] ?? null]
  // nor is it Available while Lidarr lacks one of them; there is nothing to search for it
  if (media.unlisted && (phase === 'imported' || !media.items.length)) phase = 'covered'
  // a date beside 'missing' is how the Stuck list knows the film is still in cinemas
  if (media.early && phase === 'missing') releasesOn = media.items[0]?.airsOn ?? ''
  updateRequest(id, { phase, releases_on: releasesOn })
  if (r.available_at !== null && phase !== 'missing') updateRequest(id, { next_search_at: null })
  if (phase === 'imported' && r.phase !== 'imported' && !db().prepare("SELECT 1 FROM request_steps WHERE request_id = ? AND kind = 'import' AND started_at >= ?").get(id, r.asked_at)) {
    logMoment(id, 'import', 'Already in the library')
  }
  // as a Report, so nothing is deleted before the Admin's click: another cut can be this far off too
  const { film, file } = media.lengths ?? { film: 0, file: 0 }
  if (phase === 'imported' && r.phase !== 'imported' && wrongLength(film, file)) {
    openProblem('reported:wrong', `The file of ${r.title} runs ${file} minutes, but the film runs ${film}: it may be another film`, { film, file }, id)
  }
  return { media, phase, uncovered }
}

/** Finds the hash of what Arrmy grabbed, which the app only says in its history. */
function confirmGrabs(rows: Download[], history: HistoryItem[]) {
  for (const d of rows.filter((d) => d.state === 'grabbing')) {
    const grabbed = history.find((h) => h.event === 'grabbed' && h.hash && h.at >= d.grabbed_at - 5_000 && ((h.guid && h.guid === d.guid) || h.title === d.title))
    if (grabbed) {
      updateDownload(d.id, { state: 'active', hash: grabbed.hash })
      // a discography brings more albums than the one searched: Lidarr's history names them all
      if (requestRow(d.request_id)?.media_type === 'music') {
        const all = history.filter((h) => h.event === 'grabbed' && h.hash === grabbed.hash).map((h) => h.itemId)
        updateDownload(d.id, { items: JSON.stringify([...new Set([...itemsOf(d), ...all])]) })
      }
      closeStep(d.request_id, 'grab', {}, d.id)
      openStep(d.request_id, 'download', 'Downloading', { release: d.title }, d.id)
    } else if (Date.now() - d.grabbed_at > GRAB_TIMEOUT) {
      // ended_at 0: not held against the release, it never got anywhere
      updateDownload(d.id, { state: 'refused', reason: 'The app has no trace of this grab', ended_at: 0 })
      closeStep(d.request_id, 'grab', { failed: 'The app has no trace of this grab' }, d.id)
      updateRequest(d.request_id, { next_search_at: 0 })
    }
  }
}

/** Takes on downloads the app started by itself, from RSS or by hand. */
function adopt(id: number, queue: QueueItem[], history: HistoryItem[]) {
  const known = downloadsOf(id)
  if (known.some((d) => d.state === 'grabbing')) return // it may be this very one
  for (const hash of new Set(queue.map((q) => q.hash))) {
    if (known.some((d) => d.hash === hash && (isLive(d) || d.state === 'imported' || d.manual))) continue
    const lines = queue.filter((q) => q.hash === hash), [q] = lines
    const grabbed = history.filter((h) => h.event === 'grabbed' && h.hash === hash).sort((a, b) => b.at - a.at)[0]
    const at = grabbed?.at ?? Date.now(), title = grabbed?.title ?? q.title
    const { lastInsertRowid } = db().prepare(`INSERT INTO downloads (request_id, state, hash, protocol, guid, title, indexer, size, quality, items, grabbed_at)
      VALUES (?, 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, hash, q.protocol, grabbed?.guid ?? null, title, q.indexer, q.size, q.quality, JSON.stringify(lines.map((l) => l.itemId)), at)
    logMoment(id, 'grab', 'Release picked', { release: title, indexer: q.indexer, size: q.size, quality: q.quality, by: 'the app itself, not a search by Arrmy' }, at)
    openStep(id, 'download', 'Downloading', { release: title }, Number(lastInsertRowid), at)
  }
}

/** What the Admin gave: imported into this title, refused, or taken out of qBittorrent. */
async function followManual(r: RequestDbRow, d: Download, media: Media) {
  let files: unknown
  const app = appName(r.media_type), hasFile = media.items.some((i) => i.hasFile)
  const outcome = await manualStep(d, app, fileVideo(r, media.appId, hasFile, (f) => { files = f }))
  if (outcome === 'wait') return
  if (outcome === 'gone') return died({ ...d, reason: 'It was removed outside Arrmy' })
  await endManual(d, outcome, files)
  if (outcome === 'imported') return resolveProblemsOf(r.id, 'It was imported', { kind: 'import-failed' })
  const { summary, detail } = refusal(r.title, app, d, outcome.refused)
  openProblem('import-failed', summary, detail, r.id)
}

/** One download: imported, failed, gone, or waiting to be imported. */
async function follow(r: RequestDbRow, d: Download, lines: QueueItem[], history: HistoryItem[]) {
  const now = Date.now()
  const events = history.filter((h) => h.hash === d.hash && h.at >= d.grabbed_at - 5_000)
  const imports = events.filter((h) => h.event === 'downloadFolderImported')
  const line = lines[0]
  // a pack is imported episode by episode
  if (imports.length && (!line || itemsOf(d).every((i) => imports.some((h) => h.itemId === i)))) {
    if (d.finished_at === null) finished(d.id, now)
    updateDownload(d.id, { state: 'imported', progress: 1, ended_at: now })
    closeStep(r.id, 'import', { files: imports.map((h) => ({ file: h.file, quality: h.quality, languages: h.languages })) }, d.id)
    resolveProblemsOf(r.id, 'It was imported', { kind: 'import-failed' })
    return
  }
  if (!line) {
    const failed = events.some((h) => h.event === 'downloadFailed')
    // for Usenet the app's queue is the only place to look
    const absent = d.protocol === 'torrent' ? d.absent_since : (d.absent_since ?? now)
    if (d.protocol !== 'torrent') updateDownload(d.id, { absent_since: absent })
    if (failed && d.finished_at === null && (d.protocol !== 'torrent' || absent !== null)) {
      return died({ ...d, reason: 'The app reports that it failed', blocklisted: 1 })
    }
    if (absent !== null && now - absent > GONE_AFTER) return died({ ...d, reason: 'It was removed outside Arrmy' })
  } else if (d.protocol !== 'torrent') {
    updateDownload(d.id, { absent_since: null, size: line.size, progress: line.size ? 1 - line.left / line.size : 0 })
    if (line.status === 'completed' && d.finished_at === null) finished(d.id, now)
  }

  const messages = [...new Set(lines.flatMap((l) => l.messages))]
  const step = importStep(download(d.id), line?.state === 'importBlocked' || messages.length > 0, now)
  if (step === 'wait') return
  updateDownload(d.id, { import_tried_at: now })
  const log = openStepOf(r.id, 'import', d.id)
  if (step === 'retry') {
    await importAgain(r.media_type, line)
    updateDownload(d.id, { import_tries: d.import_tries + 1 })
    if (log) patchStep(log, { tries: d.import_tries + 1, appSays: messages })
  } else if (r.available_at !== null) {
    // the library already has what was requested: a better copy that will not go in is no Problem
    updateDownload(d.id, { state: 'dead', reason: `It could not be imported: ${messages.join('; ')}`, ended_at: now })
    closeStep(r.id, 'import', { failed: messages }, d.id)
  } else {
    openProblem('import-failed', `${r.title} was downloaded but ${appName(r.media_type)} cannot import it`,
      { release: d.title, hash: d.hash, appSays: messages, tries: d.import_tries }, r.id)
  }
}

// --- Plex

async function inPlex(id: number, media: Media): Promise<void> {
  const r = requestRow(id), type = r?.media_type
  if (!r || r.available_at !== null || isBook(type) || type === 'podcast' || type === 'manga' || type === 'comic' || !type) return
  const without = media.items.filter((i) => isSpecial(i) && i.aired && !i.hasFile).length
  if (!env.PLEX_TOKEN) return available(r, without, `PLEX_TOKEN is not set, so this is the moment ${appName(r.media_type)} imported it`)
  const step = openStepOf(id, 'plex') ?? openStep(id, 'plex', 'Waiting for it to show in Plex')
  const now = Date.now(), due = now - (r.plex_tried_at ?? 0) >= PLEX_WAIT
  if (r.plex_tries > MAX_PLEX_TRIES && !due) return
  if (await plexHas(type, r.external_id, await filesOf(r, media)) !== null) return available(r, without)
  if (!due) return
  if (r.plex_tries >= MAX_PLEX_TRIES) {
    openProblem('not-in-plex', `${r.title} is in the library but Plex does not show it`, { scans: r.plex_tries }, id)
  }
  await plexScan(type)
  updateRequest(id, { plex_tries: r.plex_tries + 1, plex_tried_at: now })
  patchStep(step, { scans: r.plex_tries + 1 })
}

function available(r: RequestDbRow, without: number, note?: string) {
  const now = Date.now()
  updateRequest(r.id, { available_at: now, next_search_at: null })
  closeStep(r.id, 'plex')
  logMoment(r.id, 'available', r.media_type === 'music' ? 'Ready to listen' : `Ready to watch${without ? ` (${without} special${without === 1 ? '' : 's'} not found)` : ''}`, { totalMs: now - r.asked_at, ...(note && { note }) }, r.asked_at)
  resolveProblemsOf(r.id, 'It became Available')
}

// --- Searches

/** Searches every movie and show Request that is due, one after the other. */
export const searches = () => searchDue('searching', "<>")
/** Music beside them: one Request can have hundreds of albums, each a search of minutes. */
export const musicSearches = () => searchDue('searchingMusic', '=')

async function searchDue(lane: 'searching' | 'searchingMusic', is: '=' | '<>'): Promise<void> {
  const state = shared()
  if (state[lane]) return
  state[lane] = true
  try {
    const due = db().prepare(`SELECT id FROM requests WHERE media_type ${is} 'music' AND removing = 0 AND (phase = 'missing' OR added = 0) AND next_search_at <= ? ORDER BY next_search_at, id`).all(Date.now())
    for (const { id } of due) await attempt(`search for request ${id}`, () => searchRequest(id as number))
  } finally {
    state[lane] = false
  }
}

/** How many albums of one Request are searched before the next Request has its turn. */
const ALBUMS_A_TURN = 3

async function add(r: RequestDbRow) {
  if (!(await ensureAdded(r))) return
  // seasons or albums asked for meanwhile still need it
  db().prepare('UPDATE requests SET added = 1 WHERE id = ? AND seasons IS ? AND asked_at = ?').run(r.id, r.seasons, r.asked_at)
}

function searchFailed(id: number, error: unknown, always = false) {
  const r = requestRow(id)
  if (!r) return
  if (!always && !counts(error)) {
    updateRequest(id, { next_search_at: Date.now() + ERROR_BACKOFF[0] })
    throw error // said once in the console
  }
  const failed = r.failed_searches + 1
  updateRequest(id, { failed_searches: failed, searched_at: Date.now(), next_search_at: Date.now() + backoff(ERROR_BACKOFF, failed) })
  if (failed >= MAX_FAILED_SEARCHES && r.available_at === null) {
    openProblem('search-failing', `Searching for ${r.title} keeps failing`, { tries: failed, error: (error as Error).message }, id)
  }
}

async function searchRequest(id: number): Promise<void> {
  let seen: Seen | null
  try {
    seen = await lock(id, async () => {
      const r = requestRow(id)
      if (!r || r.removing) return null
      await add(r)
      return look(id)
    })
  } catch (error) {
    return searchFailed(id, error)
  }
  // null right after adding a show or an artist: Sonarr or Lidarr is still fetching what is in it
  if (!seen) return updateRequest(id, { next_search_at: Date.now() + 15_000 })
  if (seen.phase !== 'missing') return

  let empty = false
  let refused: unknown
  let seasons = [...new Set(seen.uncovered.map((i) => i.season))]
  // albums take turns: what is left of this round is kept in memory, and the Request goes to the back of the line
  const { rounds } = shared(), asked = requestRow(id)
  if (!asked) return
  const music = asked.media_type === 'music'
  let round = rounds.get(id)
  if (music) {
    if (round?.asked !== asked.asked_at) rounds.set(id, round = { asked: asked.asked_at, left: [...seasons] as number[], empty: false })
    seasons = round.left.splice(0, ALBUMS_A_TURN).filter((album) => seasons.includes(album))
  }
  for (const season of seasons) {
    let releases: Release[]
    try {
      releases = await searchFor(id, seen.media, season)
    } catch (error) {
      // the app answered a moment ago, so a search that breaks off or times out is a failed search
      return searchFailed(id, error, true)
    }
    const result = await lock(id, () => grabBest(id, season, releases))
    if (result === 'stop') return updateRequest(id, { next_search_at: Date.now() + ERROR_BACKOFF[0] })
    if (result === 'gone') return
    if (result === 'empty') empty = true
    if (result instanceof Error) refused = result
  }
  if (round && music) {
    round.empty ||= empty
    if (!refused && round.left.length) return updateRequest(id, { next_search_at: Date.now() })
    empty = round.empty
    rounds.delete(id)
  }
  if (refused) return searchFailed(id, refused, true)

  const r = requestRow(id)
  if (!r) return
  const empties = empty ? r.empty_searches + 1 : 0
  // an Available Request has nothing to wait for: new episodes come by the app's RSS
  updateRequest(id, { failed_searches: 0, empty_searches: empties, next_search_at: r.available_at !== null ? null : Date.now() + backoff(SEARCH_BACKOFF, empties) })
  resolveProblemsOf(id, 'The search works again', { kind: 'search-failing' })
}

/** A season of a show, or an album by its Lidarr id. */
const partOf = (r: RequestDbRow, season: number) =>
  r.media_type === 'music' ? albumsOf(r).find((a) => a.id === season)?.title ?? 'an album' : `season ${season}`

/** Asks the app for every release and logs all of them with why each was turned down. */
export async function searchFor(id: number, media: Media, season: number | null): Promise<Release[]> {
  const r = requestRow(id)!
  const label = season === null ? 'Searching for a release' : `Searching for a release of ${partOf(r, season)}`
  const step = openStep(id, 'search', label)
  try {
    const releases = markTried(await readReleases(r.media_type, media.appId, season), downloadsOf(id), Date.now())
    const acceptable = releases.filter((x) => x.acceptable).length
    patchStep(step, {
      found: releases.length, acceptable,
      releases: releases.map((x) => ({ name: x.title, indexer: x.indexer, size: x.size, quality: x.quality, languages: x.languages, seeders: x.seeders, turnedDown: x.reasons })),
    }, Date.now())
    // only the latest list of a search is kept: a title never found is searched daily for good. The older steps keep their counts
    db().prepare("UPDATE request_steps SET detail = json_remove(detail, '$.releases') WHERE request_id = ? AND kind = 'search' AND label = ? AND id <> ? AND json_type(detail, '$.releases') IS NOT NULL").run(id, label, step)
    updateRequest(id, { searched_at: Date.now(), search_note: commonestReasons(releases) || (releases.length ? null : 'No indexer has a release') })
    return releases
  } catch (error) {
    patchStep(step, { failed: (error as Error).message }, Date.now())
    throw error
  }
}

/** Grabs until everything still needed of this season is covered. Everything is read again first: the search took a while. */
async function grabBest(id: number, season: number | null, releases: Release[]): Promise<'grabbed' | 'empty' | 'stop' | 'gone' | Error> {
  const seen = await look(id)
  if (!seen) return 'gone'
  const r = requestRow(id)!
  const needed = new Set(seen.uncovered.filter((i) => i.season === season).map((i) => i.id))
  if (!needed.size) return 'grabbed' // the app was faster
  const grabbed = new Set<number>(), refusals: Error[] = []
  let left = releases
  for (let pick; needed.size && refusals.length < MAX_REFUSALS && (pick = pickRelease(left, needed, grabbed));) {
    const result = await grab(r, seen.media.appId, pick)
    if (result === 'stop' || result === 'expired') return 'stop'
    left = left.filter((x) => x !== pick)
    if (result instanceof Error) refusals.push(result)
    else for (const item of pick.items) { grabbed.add(item); needed.delete(item) }
  }
  if (!needed.size) return 'grabbed'
  if (refusals.length >= MAX_REFUSALS) return refusals.at(-1)! // more likely the app or qBittorrent than every release
  // Nothing acceptable is left for what is still needed: a Problem at once if releases were tried for it, otherwise
  // only when the whole backoff found nothing. Only released titles are ever searched.
  const tried = downloadsOf(id).filter((d) => !d.manual && ['dead', 'refused'].includes(d.state) && d.ended_at && itemsOf(d).some((i) => needed.has(i)))
  if (r.available_at !== null) return 'empty'
  // in cinemas, good copies are rare and nobody can hurry them: searched daily without a Problem
  if (seen.media.early) return 'empty'
  const what = `${r.title}${season === null ? '' : ` ${partOf(r, season)}`}`
  const lastSearch = { found: releases.length, turnedDown: commonestReasons(releases, 5) }
  if (tried.length) {
    openProblem('out-of-releases', `Every acceptable release of ${what} was tried and none worked`,
      { tried: tried.map((d) => ({ release: d.title, indexer: d.indexer, quality: d.quality, why: d.reason })), lastSearch }, id)
  } else if (backoffRanOut(r.empty_searches + 1)) {
    openProblem('nothing-found', `No search has found an acceptable release of ${what}`, { searches: r.empty_searches + 1, lastSearch }, id)
  }
  return 'empty'
}

/**
 * Sends one release to the app. The row is written before the app is asked, so a stop in the middle leaves
 * 'grabbing', which blocks any other grab until the app's history says what became of it. Call it inside lock().
 */
export async function grab(r: RequestDbRow, appId: number, release: Release): Promise<'ok' | 'stop' | 'expired' | Error> {
  const id = Number(db().prepare(`INSERT INTO downloads (request_id, state, protocol, guid, title, indexer, size, quality, items, grabbed_at)
    VALUES (?, 'grabbing', ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(r.id, release.protocol, release.guid, release.title, release.indexer, release.size, release.quality, JSON.stringify(release.items), Date.now()).lastInsertRowid)
  openStep(r.id, 'grab', 'Release picked', { release: release.title, indexer: release.indexer, size: release.size, quality: release.quality }, id)
  const failed = (reason: string, endedAt: number) => {
    updateDownload(id, { state: 'refused', reason, ended_at: endedAt })
    closeStep(r.id, 'grab', { failed: reason }, id)
  }
  try {
    await sendRelease(r.media_type, appId, release)
  } catch (error) {
    // no answer: it may have gone through all the same
    if (!(error instanceof HttpError)) return 'stop'
    if (error.status === 404) return failed('The app no longer remembers this search', 0), 'expired'
    // 409: the indexer or qBittorrent refused this release. Anything else is the release's fault only if qBittorrent is fine.
    if (error.status !== 409 && !(await qbit.get('/app/version').then(() => true, () => false))) return failed('qBittorrent is not answering', 0), 'stop'
    failed(`It could not be fetched: ${error.message}`, Date.now())
    return error
  }
  // its hash, from the app's history; if that fails now, reconcile finds it
  await attempt(`request ${r.id}`, async () => confirmGrabs(downloadsOf(r.id), await readHistory(r.media_type, appId)))
  return 'ok'
}

/** What the page and the Doctarr need to search by hand: the title in the app, added if it isn't there. */
export async function ready(id: number): Promise<{ media: Media; seasons: (number | null)[] }> {
  return lock(id, async () => {
    const r = requestRow(id)
    if (!r || r.removing) throw new Error('That Request no longer exists.')
    await add(r)
    const seen = await look(id)
    if (!seen) throw new Error(r.media_type === 'music' ? 'Lidarr is still loading this artist. Try again in a minute.' : 'Sonarr is still loading this show. Try again in a minute.')
    const missing = [...new Set(seen.uncovered.map((i) => i.season))]
    return { media: seen.media, seasons: missing.length ? missing : seasonsOf(r) ?? (r.media_type === 'music' ? seen.media.items.map((i) => i.season) : [null]) }
  })
}
