// Requests, their downloads and their Request Log in SQLite, and the little that is shared in memory.
import type { SQLInputValue } from 'node:sqlite'
import { HttpError } from '../apps/http.ts'
import { db } from '../db.ts'
import type { DownloadFacts, LogStep, MediaType, Phase, RequestFacts, Scope } from './rules.ts'

export type RequestDbRow = RequestFacts & {
  id: number; media_type: MediaType; scope: Scope; external_id: number; narrator: string; title: string; year: number | null; poster: string | null
  seasons: string | null; requested_by: string; requested_at: number; asked_at: number; app_id: number | null; phase: Phase
  plex_tries: number; plex_tried_at: number | null; removing: number
  /** 1: in the app with everything asked for; of a podcast, in Audiobookshelf. */
  added: number
  /** 1: a TV Request that also gets the seasons that come out later. */
  follow: number
  /** Of a podcast Request; see podcasts.ts. */
  podcast: string | null
  /** Of a music Request: the artist's MusicBrainz id ('' otherwise) and its Albums (JSON). */
  mbid: string; albums: string | null
  /** Of a manga Request; see manga.ts. */
  manga: string | null
  /** Of a comic Request; see comics.ts. */
  comic: string | null
  /** What the Media Server knows it by, for "Open in"; see openinrules.ts. */
  shown_as: string | null
}
/** One chosen album. id is Lidarr's, known once Lidarr lists it. */
export type Album = { mbid: string; title: string; year: number | null; id?: number; available?: boolean }
/** One book of a Request. Its phase is about the files; available_at is when Audiobookshelf or Kavita showed it. */
export type BookRow = RequestFacts & {
  id: number; request_id: number; work_id: number; title: string; author: string | null; year: number | null; position: number | null
  /** Of an Edition; null for any, through LazyLibrarian. */
  narrator: string | null
  added: number; shown_tries: number; shown_tried_at: number | null; problem: string | null; shown_as: string | null
}
export type Download = DownloadFacts & {
  id: number; request_id: number; hash: string | null; guid: string | null; title: string; indexer: string | null
  quality: string | null; items: string; seen_at: number | null; absent_since: number | null; bytes: number
  best_seeders: number; best_peers: number; import_tries: number; import_tried_at: number | null; removing_at: number | null
  forced: number; blocklisted: number; reason: string | null; ended_at: number | null
  /** Given by the Admin. Arrmy never swaps or deletes a magnet's torrent. */
  manual: 'magnet' | 'upload' | null
  /** Where Arrmy imports it from. Of a book LazyLibrarian could not match: set once Arrmy looked, '' when there was nothing to import. */
  path: string | null
  command: number | null
  /** Of an Edition: the torrent's files that are the book, and whether Arrmy added the torrent. */
  files: string | null; ours: number
}

export const requestRow = (id: number) => db().prepare('SELECT * FROM requests WHERE id = ?').get(id) as RequestDbRow | undefined
export const booksOf = (requestId: number) =>
  db().prepare('SELECT * FROM request_books WHERE request_id = ? ORDER BY position IS NULL, position, year IS NULL, year, id').all(requestId) as BookRow[]
export const download = (id: number) => db().prepare('SELECT * FROM downloads WHERE id = ?').get(id) as Download
export const downloadsOf = (requestId: number) => db().prepare('SELECT * FROM downloads WHERE request_id = ? ORDER BY id').all(requestId) as Download[]
export const seasonsOf = (r: RequestDbRow): number[] | null => r.seasons && JSON.parse(r.seasons)
export const albumsOf = (r: RequestDbRow): Album[] => (r.albums ? JSON.parse(r.albums) : [])
export const itemsOf = (d: Download): number[] => JSON.parse(d.items)
export const isLive = (d: Download) => ['grabbing', 'active', 'removing'].includes(d.state)

/** Column names come from our own code only. A row that has these values already is not written: the loop sets the same ones every 30 seconds, and each write waits for the disk. */
const update = (table: string) => (id: number, values: Record<string, SQLInputValue>): void => {
  const keys = Object.keys(values), to = Object.values(values)
  db().prepare(`UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ? AND (${keys.map((k) => `${k} IS NOT ?`).join(' OR ')})`).run(...to, id, ...to)
}
export const updateRequest = update('requests')
export const updateDownload = update('downloads')
export const updateBook = update('request_books')

// --- The Request Log. A Requester sees labels, so no release names, indexers or errors in them.

type Detail = Record<string, unknown>

export function openStep(requestId: number, kind: string, label: string, detail: Detail = {}, downloadId?: number, at = Date.now()): number {
  return Number(db().prepare('INSERT INTO request_steps (request_id, download_id, kind, label, started_at, detail) VALUES (?, ?, ?, ?, ?, ?)')
    .run(requestId, downloadId ?? null, kind, label, at, JSON.stringify(detail)).lastInsertRowid)
}

/** Adds to a step's detail; ended closes it. */
export function patchStep(id: number, detail: Detail, ended?: number): void {
  const row = db().prepare('SELECT detail FROM request_steps WHERE id = ?').get(id)
  if (!row) return // its Request was removed meanwhile
  db().prepare('UPDATE request_steps SET detail = ?, ended_at = ifnull(ended_at, ?) WHERE id = ?')
    .run(JSON.stringify({ ...JSON.parse(row.detail as string), ...detail }), ended ?? null, id)
}

export function logMoment(requestId: number, kind: string, label: string, detail: Detail = {}, startedAt = Date.now()): void {
  db().prepare('INSERT INTO request_steps (request_id, kind, label, started_at, ended_at, detail) VALUES (?, ?, ?, ?, ?, ?)')
    .run(requestId, kind, label, startedAt, Date.now(), JSON.stringify(detail))
}

/** More seasons for a show's Request, which starts over for them, also when it was Available. */
export function addSeasons(r: RequestDbRow, added: number[], label: string): void {
  updateRequest(r.id, {
    seasons: JSON.stringify([...seasonsOf(r)!, ...added].sort((a, b) => a - b)), asked_at: Date.now(), available_at: null, added: 0, phase: 'missing',
    next_search_at: 0, empty_searches: 0, failed_searches: 0, plex_tries: 0, plex_tried_at: null,
  })
  logMoment(r.id, 'requested', label, { seasons: added })
}

export const openStepOf = (requestId: number, kind: string, downloadId: number | null = null) =>
  db().prepare('SELECT id FROM request_steps WHERE request_id = ? AND kind = ? AND download_id IS ? AND ended_at IS NULL')
    .get(requestId, kind, downloadId)?.id as number | undefined

export function closeStep(requestId: number, kind: string, detail: Detail = {}, downloadId: number | null = null, at = Date.now()): void {
  const id = openStepOf(requestId, kind, downloadId)
  if (id) patchStep(id, detail, at)
}

export function endDownloadStep(d: Download, now: number): void {
  closeStep(d.request_id, 'download', {
    averageSpeed: Math.round(d.bytes / Math.max((now - d.grabbed_at) / 1000, 1)), bestSeeders: d.best_seeders, bestPeers: d.best_peers, downloaded: d.bytes,
  }, d.id, now)
}

/** of: which book of several, for the label. */
export function finished(id: number, now: number, of = ''): void {
  updateDownload(id, { finished_at: now })
  const d = download(id)
  endDownloadStep(d, now)
  openStep(d.request_id, 'import', `Filing it in the library${of}`, {}, id)
  checkSoon()
}

/** What the Requests list draws its stages from, in allSteps' order. Read every 5 seconds for every Request on its way, so
 *  without the details and speed samples, which are most of a log. */
export const stepTimes = (requestId: number): Pick<LogStep, 'kind' | 'startedAt'>[] =>
  db().prepare('SELECT kind, started_at FROM request_steps WHERE request_id = ? ORDER BY started_at, id').all(requestId)
    .map((s: any) => ({ kind: s.kind, startedAt: new Date(s.started_at).toISOString() }))

export function allSteps(requestId: number): LogStep[] {
  const samples = db().prepare('SELECT at, speed, seeders, peers FROM download_samples WHERE download_id = ? ORDER BY at')
  return db().prepare('SELECT * FROM request_steps WHERE request_id = ? ORDER BY started_at, id').all(requestId).map((s: any) => ({
    id: s.id, kind: s.kind, label: s.label,
    startedAt: new Date(s.started_at).toISOString(),
    endedAt: s.ended_at && new Date(s.ended_at).toISOString(),
    durationMs: s.ended_at && s.ended_at - s.started_at,
    detail: { ...JSON.parse(s.detail), ...(s.kind === 'download' && { samples: samples.all(s.download_id) }) },
  }))
}

// --- Shared in memory. On globalThis because Next bundles the loop and the pages apart. Losing it loses nothing.

type Shared = { started: boolean; reconcileAt: number; sweepAt?: number; newSeasonsAt: number; historyAt: number; watchlistsAt: number; watchlistsRanAt: number; readingWatchlists: boolean; searching: boolean; searchingMusic: boolean; readingManga: boolean; mangaAt: number; readingComics: boolean; comicsAt: number; rounds: Map<number, { asked: number; left: number[]; empty: boolean }>; searchingBooks: boolean; locks: Map<number, Promise<void>>; complaints: Map<string, string> }
const globals = globalThis as { arrmyRequests?: Shared }
export const shared = (): Shared =>
  (globals.arrmyRequests ??= { started: false, reconcileAt: 0, newSeasonsAt: 0, historyAt: 0, watchlistsAt: 0, watchlistsRanAt: 0, readingWatchlists: false, searching: false, searchingMusic: false, readingManga: false, mangaAt: 0, readingComics: false, comicsAt: 0, rounds: new Map(), searchingBooks: false, locks: new Map(), complaints: new Map() })

/** The next tick reads the apps again instead of waiting its 30 seconds. */
export const checkSoon = () => { shared().reconcileAt = shared().mangaAt = shared().comicsAt = 0 }

/** One at a time per Request: everything that grabs, removes or reads the app to decide on it. */
export async function lock<T>(requestId: number, work: () => Promise<T>): Promise<T> {
  const { locks } = shared()
  const result = (locks.get(requestId) ?? Promise.resolve()).then(work)
  const settled = result.then(() => {}, () => {})
  locks.set(requestId, settled)
  try {
    return await result
  } finally {
    if (locks.get(requestId) === settled) locks.delete(requestId)
  }
}
export const isLocked = (requestId: number) => shared().locks.has(requestId)

/** The app is up but cannot do it: that counts. An app that is down doesn't: Arrmy waits for it. */
export const counts = (error: unknown) => error instanceof HttpError && ![502, 503, 504, 509].includes(error.status)

/** Runs work; an error is said once per change and swallowed: the loop simply comes back later. */
export async function attempt(what: string, work: () => Promise<unknown>): Promise<void> {
  const { complaints } = shared()
  try {
    await work()
    complaints.delete(what)
  } catch (error) {
    const message = (error as Error).message
    if (complaints.get(what) !== message) console.error(`[requests] ${what}: ${message}`)
    complaints.set(what, message)
  }
}
