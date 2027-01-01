// The loop's part for Editions: audiobooks with a named narrator, which LazyLibrarian does not know. Arrmy picks the release,
// adds it to qBittorrent, takes only the book's own files of a series pack, and has the filer put them in the library.
import { audiobooks } from '../apps/audiobookshelf.ts'
import { fileInLibrary } from '../apps/filer.ts'
import { HttpError } from '../apps/http.ts'
import { qbit } from '../apps/qbit.ts'
import { magnetOf, type Releases, releasesOf } from '../books/narrators.ts'
import { db } from '../db.ts'
import { endManual, manualStep, type Outcome, refusal } from '../manual/import.ts'
import { ownFolder } from '../manual/rules.ts'
import { type BookRequest, bookRow, cameUpEmpty, died, downloadsFor, inLibrary, of, problem, searchFailed, settle, shelf, show, solved } from './books.ts'
import { destination, type EditionRelease, filedAs, pickFiles, readBy, type TorrentFile, type Wanted } from './editionrules.ts'
import { deleteTorrents, readTorrents } from './media.ts'
import { CATEGORY, commonestReasons, deadReason, markTried, MAX_REFUSALS } from './rules.ts'
import {
  attempt, type BookRow, booksOf, checkSoon, counts, type Download, download, finished, isLive, isLocked, itemsOf, lock, logMoment, openStep, patchStep,
  type RequestDbRow, requestRow, updateBook, updateDownload,
} from './store.ts'

/** Where qBittorrent keeps the torrents of books, those Arrmy added in a folder each, and the only place the filer takes files from. */
const TORRENTS = '/data/torrents/books/'

export const seriesOf = (r: Pick<RequestDbRow, 'scope' | 'title'>) => (r.scope === 'series' ? r.title.replace(/ \(series\)$/, '') : null)
const wanted = (r: RequestDbRow, b: BookRow): Wanted => ({ title: b.title, author: b.author, position: b.position, series: seriesOf(r) })
const chosen = (d: Download): string[] | null => d.files && JSON.parse(d.files)
/** Empty while qBittorrent has no list yet, or no such torrent. */
const filesIn = async (d: Download) => (await qbit.get<TorrentFile[] | undefined>('/torrents/files', { hash: d.hash!.toLowerCase() }).catch((error) => {
  if (error instanceof HttpError && error.status === 404) return []
  throw error
})) ?? []

/** Whether a download is of a book with a named narrator. */
export const isEdition = (d: Download) => !!bookRow(itemsOf(d)[0]!)?.narrator

// --- Searching

/** Finds the narrator's best release and starts it. */
export async function searchEdition(id: number): Promise<void> {
  const requestId = bookRow(id)!.request_id
  /** Nothing when there is nothing to search: the library has it, or it is on its way. Call it inside lock(). */
  const missing = async () => {
    const r = requestRow(requestId) as BookRequest | undefined, b = bookRow(id)
    if (!r || !b || r.removing || b.available_at !== null) return
    if (await (await shelf(r.media_type))(b)) return inLibrary(r, b)
    updateBook(id, { added: 1 })
    if (downloadsFor(b).some(isLive)) return updateBook(id, { phase: 'covered' })
    return { r, b }
  }
  let start: Awaited<ReturnType<typeof missing>>
  try {
    start = await lock(requestId, missing)
  } catch (error) {
    if (!counts(error)) throw error
    return searchFailed(id, error)
  }
  if (!start) return

  const step = openStep(requestId, 'search', `Searching for a release${of(start.r, start.b)}`)
  let found: Releases
  try {
    found = await releasesOf(wanted(start.r, start.b))
  } catch (error) {
    patchStep(step, { failed: (error as Error).message }, Date.now())
    return searchFailed(id, error)
  }
  await lock(requestId, async () => {
    const now = Date.now(), still = await missing()
    if (!still) return patchStep(step, {}, now)
    const { r, b } = still, narrator = b.narrator!
    const releases = markTried(readBy(found.releases, narrator), downloadsFor(b), now), good = releases.filter((x) => x.acceptable)
    patchStep(step, {
      found: releases.length, acceptable: good.length, ...(found.failed.length && { note: `${found.failed.join(' and ')} did not answer.` }),
      releases: releases.map((x) => ({ name: x.title, indexer: x.indexer, size: x.size, quality: x.quality, languages: [], seeders: x.seeders, turnedDown: x.reasons })),
    }, now)
    updateBook(id, { searched_at: now, search_note: commonestReasons(releases) || null })
    for (const release of good.slice(0, MAX_REFUSALS)) {
      if (!await grab(r, b, release)) continue
      solved(id, 'The search works again', 'search-failing')
      updateBook(id, { phase: 'covered', empty_searches: 0, failed_searches: 0 })
      return checkSoon()
    }
    // a source that was down may have it
    if (found.failed.length) return searchFailed(id, new Error(`${found.failed.join(' and ')} did not answer`))
    solved(id, 'The search works again', 'search-failing')
    cameUpEmpty(r, b, now, `read by ${narrator}`)
  })
}

/** Adds one release to qBittorrent, stopped until its files are chosen. False when it cannot be had. */
async function grab(r: BookRequest, b: BookRow, x: EditionRelease): Promise<boolean> {
  const torrent = await magnetOf(x), [there] = torrent ? await readTorrents([torrent.hash]) : []
  // written before qBittorrent is asked: after a stop right here it is absent, and counts as gone. Its link can hold a key, so it is not kept.
  const id = Number(db().prepare(`INSERT INTO downloads (request_id, state, hash, guid, title, indexer, size, quality, items, grabbed_at, ours) VALUES (?, 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(r.id, torrent?.hash ?? null, x.guid.split('?')[0]!, x.title, x.indexer, x.size, x.quality, JSON.stringify([b.id]), Date.now(), Number(!!torrent && !there)).lastInsertRowid)
  const refused = (reason: string) => {
    updateDownload(id, { state: 'refused', reason, ended_at: Date.now() })
    return false
  }
  if (!torrent) return refused('The indexer gave no magnet link')
  if (!there) {
    try {
      const answer = await qbit.post<unknown>('/torrents/add', { urls: torrent.magnet, category: CATEGORY.audiobook, ...ownFolder(torrent.hash), stopCondition: 'MetadataReceived' })
      if (answer === 'Fails.') return refused('qBittorrent refused it')
    } catch (error) {
      if (!(error instanceof HttpError)) throw error // no answer: it may have gone through, and the loop sees whether it did
      return refused(`qBittorrent refused it: ${error.message}`)
    }
  }
  logMoment(r.id, 'grab', `Release picked${of(r, b)}`, { release: x.title, indexer: x.indexer, size: x.size, quality: x.quality, by: 'Arrmy', ...(there && { note: 'qBittorrent had this torrent already' }) })
  openStep(r.id, 'download', `Downloading${of(r, b)}`, { release: x.title }, id)
  return true
}

// --- Following

export async function reconcileEditions(): Promise<void> {
  const rows = db().prepare(`SELECT id FROM requests r WHERE removing = 0
    AND EXISTS (SELECT 1 FROM request_books WHERE request_id = r.id AND narrator IS NOT NULL AND added = 1 AND available_at IS NULL)`).all() as { id: number }[]
  let read: ReturnType<typeof shelf> | undefined
  for (const { id } of rows) {
    if (isLocked(id)) continue
    await attempt(`Edition of request ${id}`, () => lock(id, async () => {
      const r = requestRow(id) as BookRequest | undefined
      if (!r || r.removing) return
      for (const b of booksOf(id)) {
        if (!b.narrator || !b.added || b.available_at !== null) continue
        if (b.phase !== 'imported') await follow(r, b)
        if (bookRow(b.id)!.phase === 'imported') await show(r, bookRow(b.id)!, await (read ??= shelf(r.media_type)))
      }
      settle(id)
    }))
  }
}

async function follow(r: BookRequest, b: BookRow): Promise<void> {
  for (const { id } of downloadsFor(b).filter((d) => d.state === 'active')) {
    let d = download(id)
    if (d.absent_since === null) {
      const files = await filesIn(d)
      if (d.files === null) {
        if (files.length) await choose(r, b, d, files)
        if (download(id).files === null) continue // no file list yet, or it was turned down
        d = download(id)
      } else if (d.finished_at === null && chosen(d)!.every((name) => (files.find((f) => f.name === name)?.progress ?? 0) >= 1)) {
        // by its own files: other books of the same pack may still be on their way
        finished(id, Date.now(), of(r, b))
        d = download(id)
      }
    }
    const outcome = await manualStep(d, 'Arrmy', file(r, b))
    if (outcome === 'wait') continue
    if (outcome === 'gone') { died(r, b, d, 'It was removed from qBittorrent'); continue }
    await endManual(d, outcome)
    if (outcome === 'imported') {
      updateBook(b.id, { phase: 'imported', next_search_at: null, shown_tries: 0, shown_tried_at: null })
      return solved(b.id, 'It was filed')
    }
    turnedDown(r, b, d, outcome.refused)
  }
  updateBook(b.id, { phase: downloadsFor(b).some(isLive) ? 'covered' : 'missing' })
}

/** What cannot be filed would not be with another release either, so nothing is searched until someone asks. */
function turnedDown(r: BookRequest, b: BookRow, d: Download, why: string) {
  updateBook(b.id, { next_search_at: null })
  const { summary, detail } = d.manual ? refusal(b.title, 'Arrmy', d, why)
    : { summary: `${b.title} read by ${b.narrator} was downloaded but could not be filed`, detail: { why, release: d.title, hash: d.hash, note: 'The torrent is still in qBittorrent. Nothing in the library was changed.' } }
  problem(r, b, 'import-failed', summary, detail)
}

/** Picks which files of the torrent are the book, once qBittorrent has the list, and lets it download those. */
async function choose(r: BookRequest, b: BookRow, d: Download, files: TorrentFile[]): Promise<void> {
  const picked = pickFiles(files, d.title, wanted(r, b), b.narrator!)
  if ('refused' in picked) {
    if (d.manual) {
      await endManual(d, picked)
      return turnedDown(r, b, d, picked.refused)
    }
    died(r, b, d, picked.refused)
    return problem(r, b, 'files-unclear', `Arrmy cannot tell which files of a download are ${b.title}`, {
      why: picked.refused, release: d.title, hash: d.hash, files: files.slice(0, 50).map((f) => f.name),
      note: 'The torrent is in qBittorrent, not downloading unless something else wanted it. Arrmy tries the next release of this narrator, if there is one.',
    })
  }
  if (!d.manual) {
    const others = db().prepare("SELECT * FROM downloads WHERE hash = ? AND id <> ? AND state IN ('active', 'imported')").all(d.hash, d.id) as Download[]
    const keep = new Set([...picked.files, ...others.flatMap((o) => chosen(o) ?? [])])
    const set = async (list: TorrentFile[], priority: string) => {
      if (list.length) await qbit.post('/torrents/filePrio', { hash: d.hash!.toLowerCase(), id: list.map((f) => f.index).join('|'), priority })
    }
    // only of a torrent Arrmy added; one that was there already keeps what it has
    if (d.ours) await set(files.filter((f) => !keep.has(f.name) && f.priority !== 0), '0')
    await set(files.filter((f) => picked.files.includes(f.name) && f.priority === 0), '1')
    const [t] = await readTorrents([d.hash!])
    if (t && /^(stopped|paused)/.test(t.state) && (d.ours || others.some((o) => o.ours))) await qbit.post('/torrents/start', { hashes: d.hash!.toLowerCase() })
  }
  updateDownload(d.id, { files: JSON.stringify(picked.files), ...(!d.manual && { size: files.filter((f) => picked.files.includes(f.name)).reduce((sum, f) => sum + f.size, 0) }) })
}

/** Has the filer link the book's files into the library. */
const file = (r: BookRequest, b: BookRow) => async (d: Download): Promise<Outcome> => {
  // it came into the library meanwhile, or a stop came between the filing and this
  if (await (await shelf(r.media_type))(b)) return 'imported'
  const [t] = await readTorrents([d.hash!])
  if (!t || /^(moving|checking)/.test(t.state)) return 'wait'
  const base = `${t.save_path!.replace(/\/$/, '')}/`
  if (!base.startsWith(TORRENTS)) return { refused: `The torrent is saved in ${base}, and only what is in ${TORRENTS} can be filed` }
  const folder = destination(wanted(r, b), b.narrator!, (await audiobooks()).map((a) => a.folder))
  const series = seriesOf(r)
  await fileInLibrary(folder, filedAs(chosen(d)!).map((f) => ({ ...f, from: base.slice(TORRENTS.length) + f.from })), {
    title: b.title, narrators: [b.narrator!], ...(b.author && { authors: [b.author] }), ...(b.year && { publishedYear: String(b.year) }),
    ...(series && { series: [b.position === null ? series : `${series} #${b.position}`] }),
  })
  updateDownload(d.id, { path: folder.join('/') })
  return 'imported'
}

// --- Dead ones

/**
 * Takes a dead download of an Edition out. Its torrent is only deleted when Arrmy added it, nothing else uses it, the Admin never gave it himself and not one of
 * its files is finished; otherwise it stays in qBittorrent. Call it inside lock().
 */
export async function dropEdition(d: Download): Promise<void> {
  const [t] = await readTorrents([d.hash!])
  // read again right before acting: it may have come back to life
  if (t && (t.downloaded !== d.bytes || !deadReason(t, CATEGORY.audiobook, d.idle_ms))) {
    return updateDownload(d.id, { state: 'active', reason: null, removing_at: null })
  }
  if (t && d.ours && t.category === CATEGORY.audiobook) {
    const shared = db().prepare("SELECT 1 FROM downloads WHERE hash = ? AND id <> ? AND (state IN ('active', 'removing', 'imported') OR manual = 'magnet')").get(d.hash, d.id)
    if (!shared && !(await filesIn(d)).some((f) => f.progress >= 1)) await deleteTorrents([t])
  }
  const b = bookRow(itemsOf(d)[0]!)!
  died(requestRow(d.request_id) as BookRequest, b, d, d.reason!)
}
