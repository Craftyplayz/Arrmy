// What people do with Requests: search, request, look, and the Admin's own actions.
import type { Account } from '../accounts.ts'
import { arr } from '../apps/arr.ts'
import { HttpError } from '../apps/http.ts'
import { audit } from '../audit.ts'
import { db } from '../db.ts'
import { type Problem, resolveProblemsOf } from '../problems.ts'
import { grab, ready, remove, searchFor } from './loop.ts'
import { appFor, connection, deleteTorrents, lookup, lookupOne, readQueue, readTorrents, type Title } from './media.ts'
import { CATEGORY, type LogStep, type MediaType, percentOf, type Release, type RequestStatus, STALLED_AFTER, statusOf, stepsFor, stuckReason } from './rules.ts'
import {
  allSteps, type Download, downloadsOf, isLive, itemsOf, lock, logMoment, type RequestDbRow, requestRow, seasonsOf, updateRequest,
} from './store.ts'

export type RequestRow = {
  id: number; mediaType: MediaType; title: string; year: number | null; poster: string | null; seasons: number[] | null
  status: RequestStatus; percent: number | null; requestedBy: string; requestedAt: string; availableAt: string | null
  /** Safe for a Requester: no release names, no reasons from the apps. stuck() says more. */
  stuckReason: string | null
}
export type SearchResult = Title & { request: { id: number; status: RequestStatus; seasons: number[] | null } | null }
export type Suggestion = Pick<Title, 'mediaType' | 'title' | 'year' | 'poster' | 'tmdbId' | 'tvdbId'>

// --- Search

/** Movies and shows taken in turns, each in its app's own order. An app that is down only drops its own. */
async function find(term: string, type: MediaType | 'all'): Promise<Title[]> {
  const text = term.trim().slice(0, 200)
  if (text.length < 2) return []
  const lists = await Promise.all((type === 'all' ? ['movie', 'tv'] as const : [type]).map((t) => lookup(t, text).catch((error) => {
    console.error(`[requests] ${(error as Error).message}`)
    return []
  })))
  return Array.from({ length: Math.max(...lists.map((l) => l.length)) }, (_, i) => lists.flatMap((l) => l[i] ?? [])).flat()
}

export async function search(term: string, type: MediaType | 'all'): Promise<SearchResult[]> {
  return (await find(term, type)).map((title) => {
    const row = rowFor(title.mediaType, (title.mediaType === 'movie' ? title.tmdbId : title.tvdbId)!)
    const request = row && toRow(row)
    return { ...title, request: request ? { id: request.id, status: request.status, seasons: request.seasons } : null }
  })
}

export const suggest = async (term: string, type: MediaType | 'all'): Promise<Suggestion[]> =>
  (await find(term, type)).slice(0, 8).map(({ mediaType, title, year, poster, tmdbId, tvdbId }) => ({ mediaType, title, year, poster, tmdbId, tvdbId }))

// --- Requests

const rowFor = (type: MediaType, externalId: number) =>
  db().prepare('SELECT * FROM requests WHERE media_type = ? AND external_id = ?').get(type, externalId) as RequestDbRow | undefined

const problemOf = (id: number) =>
  db().prepare("SELECT summary, status FROM problems WHERE request_id = ? AND status <> 'resolved' ORDER BY id LIMIT 1").get(id) as Pick<Problem, 'summary' | 'status'> | undefined

const reasonFor = (r: RequestDbRow, detailed: boolean) => stuckReason(r, downloadsOf(r.id), problemOf(r.id), Date.now(), detailed)

function toRow(r: RequestDbRow): RequestRow {
  const downloads = downloadsOf(r.id), status = statusOf(r.available_at, downloads)
  return {
    id: r.id, mediaType: r.media_type, title: r.title, year: r.year, poster: r.poster, seasons: seasonsOf(r),
    status, percent: status === 'downloading' ? percentOf(downloads, r.asked_at) : null,
    requestedBy: r.requested_by, requestedAt: new Date(r.requested_at).toISOString(),
    availableAt: r.available_at === null ? null : new Date(r.available_at).toISOString(), stuckReason: reasonFor(r, false),
  }
}

/** Newest first. */
export const listRequests = (): RequestRow[] =>
  (db().prepare('SELECT * FROM requests ORDER BY requested_at DESC, id DESC').all() as RequestDbRow[]).map(toRow)

export function getRequest(id: number): RequestRow | null {
  const row = requestRow(id)
  return row ? toRow(row) : null
}

export const requestLog = (id: number, viewer: Account): LogStep[] => stepsFor(allSteps(id), viewer.role)

const seasonList = (seasons: number[]) => `season${seasons.length === 1 ? '' : 's'} ${seasons.join(', ')}`

/** Its errors are plain words that can be shown to anyone. The loop does the rest within seconds. */
export async function createRequest(
  account: Account, input: { mediaType: 'movie'; tmdbId: number } | { mediaType: 'tv'; tvdbId: number; seasons?: number[] },
): Promise<RequestRow> {
  // callers pass on what a browser sent
  if (input?.mediaType !== 'movie' && input?.mediaType !== 'tv') throw new Error('That cannot be requested.')
  const type = input.mediaType, externalId = input.mediaType === 'movie' ? input.tmdbId : input.tvdbId
  if (!Number.isSafeInteger(externalId) || externalId < 1) throw new Error('That title is not known.')
  const before = rowFor(type, externalId)
  if (before && type === 'movie') return toRow(before)

  let title: Title | undefined
  try {
    title = await lookupOne(type, externalId)
  } catch (error) {
    console.error(`[requests] ${(error as Error).message}`)
    if (!(error instanceof HttpError && error.status === 404)) throw new Error('Requests are not working right now. Try again in a few minutes.')
  }
  if (!title) throw new Error('That title is not known.')

  let seasons: number[] | null = null
  if (input.mediaType === 'tv') {
    const all = title.seasons!
    seasons = input.seasons === undefined ? all.filter((s) => s > 0) : Array.isArray(input.seasons) ? [...new Set(input.seasons)].sort((a, b) => a - b) : []
    if (!seasons.length) throw new Error('Choose at least one season.')
    if (!seasons.every((s) => all.includes(s))) throw new Error('This show does not have that season.')
  }

  // no waiting from here on, so two people asking at once cannot get in between
  const now = Date.now()
  const { changes } = db().prepare(`INSERT INTO requests (media_type, external_id, title, year, poster, seasons, requested_by, requested_at, asked_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`)
    .run(type, externalId, title.title, title.year, title.poster, seasons && JSON.stringify(seasons), account.username, now, now)
  const row = rowFor(type, externalId)!
  if (changes) {
    logMoment(row.id, 'requested', `Requested by ${account.username}`, seasons ? { seasons } : {})
  } else if (seasons) {
    if (row.removing) throw new Error('This show is being removed. Try again in a minute.')
    const had = seasonsOf(row)!
    const added = seasons.filter((s) => !had.includes(s))
    if (added.length) {
      updateRequest(row.id, {
        seasons: JSON.stringify([...had, ...added].sort((a, b) => a - b)), asked_at: now, available_at: null, added: 0, phase: 'missing',
        next_search_at: 0, empty_searches: 0, failed_searches: 0, plex_tries: 0, plex_tried_at: null,
      })
      logMoment(row.id, 'requested', `${account.username} added ${seasonList(added)}`, { seasons: added })
    }
  }
  return toRow(requestRow(row.id)!)
}

// --- The Stuck list

export async function stuck(): Promise<{ notices: string[]; requests: { request: RequestRow; reason: string }[] }> {
  const up = (app: 'radarr' | 'sonarr', notice: string) => arr(app, 5_000).get('/system/status').then(() => [], () => [notice])
  const notices = await Promise.all([
    connection(5_000).then(
      (status) => (status === 'disconnected' ? ['qBittorrent has no connection, so nothing can download. The VPN can say it is fine all the same.'] : []),
      () => ['qBittorrent is not answering, so nothing can download.']),
    up('radarr', 'Radarr is not answering, so movies are waiting.'),
    up('sonarr', 'Sonarr is not answering, so shows are waiting.'),
  ])
  const rows = db().prepare('SELECT * FROM requests WHERE available_at IS NULL ORDER BY asked_at').all() as RequestDbRow[]
  return {
    notices: notices.flat(),
    requests: rows.flatMap((r) => {
      const reason = reasonFor(r, true)
      return reason === null ? [] : [{ request: toRow(r), reason }]
    }),
  }
}

// --- The Admin's

function adminOnly(account: Account, id: number): RequestDbRow {
  if (account?.role !== 'admin') throw new Error('Only the Admin can do that.')
  const row = requestRow(id)
  if (!row) throw new Error('That Request no longer exists.')
  return row
}

const searchNow = (id: number) => updateRequest(id, { next_search_at: 0, empty_searches: 0, failed_searches: 0 })

/** The Doctarr acts with the Admin's rights under its own name, which no account can have. */
const whoAsked = (account: Account) => (account.username === 'doctarr' ? 'The Doctarr' : 'The Admin')

export async function searchAgain(admin: Account, id: number): Promise<void> {
  const r = adminOnly(admin, id)
  audit(admin.username, 'Searched again', { request: id, title: r.title })
  logMoment(id, 'admin', `${whoAsked(admin)} asked for another search`)
  searchNow(id)
}

/** Drops the downloads that are not moving, or all of them if every one moves. */
export async function tryAnotherRelease(admin: Account, id: number): Promise<void> {
  const r = adminOnly(admin, id)
  audit(admin.username, 'Tried another release', { request: id, title: r.title })
  logMoment(id, 'admin', `${whoAsked(admin)} asked for another release`)
  const active = downloadsOf(id).filter((d) => d.state === 'active')
  const still = active.filter((d) => d.finished_at !== null || d.idle_ms >= STALLED_AFTER || !d.has_metadata)
  for (const d of still.length ? still : active) remove(d, `${whoAsked(admin)} asked for another release`, true)
  searchNow(id)
}

/** The only code that deletes media files. */
export async function removeRequest(admin: Account, id: number): Promise<void> {
  adminOnly(admin, id)
  // the loop leaves it alone from here on, and lock() waits for what it is doing
  updateRequest(id, { removing: 1 })
  try {
    await lock(id, async () => {
      const r = requestRow(id)
      if (!r) return
      const hashes = await removeFromApp(r)
      const elsewhere = db().prepare("SELECT 1 FROM downloads WHERE hash = ? AND request_id <> ? AND state <> 'dead'")
      for (const d of downloadsOf(id)) if (d.hash && d.protocol === 'torrent') hashes.add(d.hash)
      const mine = [...hashes].filter((hash) => !elsewhere.get(hash, id))
      const torrents = mine.length ? (await readTorrents(mine)).filter((t) => t.category === CATEGORY[r.media_type]) : []
      if (torrents.length) await deleteTorrents(torrents)
      resolveProblemsOf(id, 'The Request was removed')
      db().prepare('DELETE FROM requests WHERE id = ?').run(id)
      audit(admin.username, 'Request removed', {
        request: id, title: r.title, year: r.year, mediaType: r.media_type, seasons: seasonsOf(r), requestedBy: r.requested_by, torrents: torrents.length,
      })
    })
  } catch (error) {
    updateRequest(id, { removing: 0 })
    throw error
  }
}

const gone = (error: unknown) => { if (!(error instanceof HttpError && error.status === 404)) throw error }

/** Takes the title and its files out of Radarr or Sonarr; the hashes of what it was downloading. */
async function removeFromApp(r: RequestDbRow): Promise<Set<string>> {
  const movie = r.media_type === 'movie', api = arr(appFor(r.media_type))
  const [found] = await api.get<any[]>(movie ? `/movie?tmdbId=${r.external_id}` : `/series?tvdbId=${r.external_id}`)
  if (!found) return new Set()
  const seasons = seasonsOf(r) ?? []
  const episodes = movie ? [] : (await api.get<any[]>(`/episode?seriesId=${found.id}`)).filter((e) => seasons.includes(e.seasonNumber))
  const ours = new Set<number>(movie ? [found.id] : episodes.map((e) => e.id))

  // unmonitored first, so the app cannot grab anything new meanwhile
  if (movie) await api.put(`/movie/${found.id}`, { ...found, monitored: false })
  else {
    await api.put(`/series/${found.id}`, { ...found, seasons: found.seasons.map((s: any) => (seasons.includes(s.seasonNumber) ? { ...s, monitored: false } : s)) })
    if (ours.size) await api.put('/episode/monitor', { episodeIds: [...ours], monitored: false })
  }
  const queue = new Map((await readQueue(r.media_type)).filter((q) => ours.has(q.itemId)).map((q) => [q.hash, q]))
  for (const q of queue.values()) await api.del(`/queue/${q.id}?removeFromClient=true&blocklist=false&skipRedownload=true`).catch(gone)

  if (movie) await api.del(`/movie/${found.id}?deleteFiles=true`).catch(gone)
  else {
    const files = await api.get<any[]>(`/episodefile?seriesId=${found.id}`)
    const others = files.some((f) => !seasons.includes(f.seasonNumber)) || found.seasons.some((s: any) => s.monitored && !seasons.includes(s.seasonNumber))
    if (!others) await api.del(`/series/${found.id}?deleteFiles=true`).catch(gone)
    else for (const f of files) if (seasons.includes(f.seasonNumber)) await api.del(`/episodefile/${f.id}`).catch(gone)
  }
  return new Set(queue.keys())
}

// --- For the Doctarr

/** A fresh search: every release, with why it was turned down. Takes as long as the indexers do. */
export async function releasesFor(requestId: number): Promise<Release[]> {
  const { media, seasons } = await ready(requestId)
  const releases: Release[] = []
  for (const season of seasons) releases.push(...(await searchFor(requestId, media, season)))
  return releases
}

/** Grabs this release, turned down or not, in place of what is being downloaded for the same movie or episodes. */
export async function grabRelease(requestId: number, release: Release): Promise<void> {
  const { media } = await ready(requestId)
  const send = (chosen: Release) => lock(requestId, async () => {
    const r = requestRow(requestId)
    if (!r || r.removing) throw new Error('That Request no longer exists.')
    const live = downloadsOf(requestId).filter(isLive)
    if (live.some((d) => d.state === 'grabbing')) throw new Error('Another release is being sent right now. Try again in two minutes.')
    const result = await grab(r, media.appId, chosen)
    if (result !== 'ok') return result
    const overlaps = (d: Download) => itemsOf(d).some((i) => chosen.items.includes(i))
    for (const d of live) if (d.state === 'active' && d.finished_at === null && overlaps(d)) remove(d, 'Replaced by a release picked by hand', true)
    return result
  })
  let result = await send(release)
  if (result === 'expired') { // the app forgets a search after half an hour
    const again = await releasesFor(requestId)
    const chosen = again.find((x) => x.guid === release.guid && x.indexerId === release.indexerId) ?? again.find((x) => x.title === release.title && x.indexer === release.indexer)
    if (!chosen) throw new Error('No indexer offers that release any more.')
    result = await send(chosen)
  }
  if (result === 'ok') return
  throw new Error(result instanceof Error ? `It could not be fetched: ${result.message}` : 'The app did not confirm it. Arrmy keeps checking whether it went through.')
}
