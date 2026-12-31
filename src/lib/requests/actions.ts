// What people do with Requests: search, request, look, and the Admin's own actions.
import type { Account } from '../accounts.ts'
import { arr } from '../apps/arr.ts'
import { podcastLibrary } from '../apps/abs-podcasts.ts'
import { audiobookLibrary } from '../apps/audiobookshelf.ts'
import { filerUp } from '../apps/filer.ts'
import { HttpError } from '../apps/http.ts'
import { kavita } from '../apps/kavita.ts'
import { lazylibrarian } from '../apps/lazylibrarian.ts'
import { audit } from '../audit.ts'
import { bookGroup, findGroups, type Group } from '../books/catalog.ts'
import { narratorsOf } from '../books/narrators.ts'
import { searchWorks } from '../books/openlibrary.ts'
import { db } from '../db.ts'
import { type Problem, resolveProblemsOf } from '../problems.ts'
import { notSpinoffs, type Work } from './bookrules.ts'
import { bookFacts, forgetBooks, markOwned, PLACE, searchBooksNow } from './books.ts'
import { narratorKey } from './editionrules.ts'
import { seriesOf } from './editions.ts'
import { checkSoon, grab, ready, remove, searchFor } from './loop.ts'
import { appFor, connection, deleteTorrents, lookup, lookupOne, readQueue, readTorrents, type Title } from './media.ts'
import { checkPodcast, findPodcasts, podcastOf } from './podcasts.ts'
import {
  type BookMedia, CATEGORY, isBook, type LogStep, type MediaType, percentOf, type Release, type RequestStatus, type Scope, STALLED_AFTER, statusOf, stepsFor, stuckReason,
} from './rules.ts'
import {
  allSteps, attempt, type BookRow, booksOf, type Download, downloadsOf, isLive, itemsOf, lock, logMoment, type RequestDbRow, requestRow, seasonsOf, updateRequest,
} from './store.ts'

export type RequestRow = {
  id: number; mediaType: MediaType; title: string; year: number | null; poster: string | null; seasons: number[] | null
  /** Of a book Request; books only when it asks for a series or author. */
  author: string | null; narrator: string | null; books: { available: number; total: number } | null
  status: RequestStatus; percent: number | null; requestedBy: string; requestedAt: string; availableAt: string | null
  /** Safe for a Requester: no release names, no reasons from the apps. stuck() says more. */
  stuckReason: string | null
  /** Of a podcast that is not Available: what it waits for, in words anyone may read. */
  waiting: string | null
}
export type SearchResult = Title & { request: { id: number; status: RequestStatus; percent: number | null; seasons: number[] | null } | null }
export type Suggestion = Pick<Title, 'mediaType' | 'title' | 'year' | 'poster' | 'tmdbId' | 'tvdbId' | 'workId'>
export { findGroups }

// --- Search

const podcastTitle = (p: Awaited<ReturnType<typeof findPodcasts>>[number]): Title => ({
  // workId carries the iTunes id
  mediaType: 'podcast', title: p.title, year: null, poster: p.cover, workId: p.itunesId, author: p.artist, owned: p.owned, overview: '', tmdbId: null, tvdbId: null, seasons: null,
  backdrop: null, rating: null, runtime: null, genres: p.genres, trailer: null,
})

const bookTitle = (mediaType: BookMedia, w: Pick<Work, 'workId' | 'title' | 'author' | 'year' | 'poster'>): Title => ({
  mediaType, title: w.title, year: w.year, poster: w.poster, workId: w.workId, author: w.author, overview: '', tmdbId: null, tvdbId: null, seasons: null,
  backdrop: null, rating: null, runtime: null, genres: [], trailer: null,
})

/** Each Media Type taken in turns, in its source's own order. A source that is down only drops its own. */
async function find(term: string, type: MediaType | 'all', all: MediaType[]): Promise<Title[]> {
  const text = term.trim().slice(0, 200)
  if (text.length < 2) return []
  const types = type === 'all' ? all : [type]
  // one question for audiobooks and ebooks: OpenLibrary's works are both
  const works = types.some(isBook) ? searchWorks(text).then(notSpinoffs) : Promise.resolve([])
  const lists = await Promise.all(types.map((t) => (isBook(t) ? works.then((list) => list.slice(0, type === 'all' ? 10 : 30).map((w) => bookTitle(t, w)))
    : t === 'podcast' ? findPodcasts(text).then((list) => list.slice(0, type === 'all' ? 10 : 30).map(podcastTitle))
    : lookup(t, text)).catch((error) => {
    console.error(`[requests] ${(error as Error).message}`)
    return []
  })))
  return Array.from({ length: Math.max(...lists.map((l) => l.length)) }, (_, i) => lists.flatMap((l) => l[i] ?? [])).flat()
}

function withRequest(title: Title): SearchResult {
  if (isBook(title.mediaType)) {
    // the Request may be for its series or author
    const book = db().prepare(`SELECT b.* FROM request_books b JOIN requests r ON r.id = b.request_id
      WHERE r.media_type = ? AND b.work_id = ? ORDER BY r.scope <> 'title', b.id LIMIT 1`).get(title.mediaType, title.workId!) as BookRow | undefined
    const downloads = book ? downloadsOf(book.request_id).filter((d) => itemsOf(d).includes(book.id)) : []
    return { ...title, request: book ? { id: book.request_id, status: statusOf(book.available_at, downloads), percent: null, seasons: null } : null }
  }
  const row = rowFor(title.mediaType, (title.mediaType === 'movie' ? title.tmdbId : title.mediaType === 'tv' ? title.tvdbId : title.workId)!)
  const request = row && toRow(row)
  return { ...title, request: request ? { id: request.id, status: request.status, percent: request.percent, seasons: request.seasons } : null }
}

export const search = async (term: string, type: MediaType | 'all'): Promise<SearchResult[]> =>
  (await find(term, type, ['movie', 'tv', 'audiobook', 'ebook', 'podcast'])).map(withRequest)

/** One title by its id in the app, for its own page. term: a podcast is only found by searching again for what found it. */
export async function titleFor(mediaType: MediaType, id: number, term = ''): Promise<SearchResult | undefined> {
  if (mediaType === 'podcast') {
    const found = (await findPodcasts(term)).find((p) => p.itunesId === id)
    return found && withRequest(podcastTitle(found))
  }
  if (isBook(mediaType)) {
    const book = (await bookGroup('title', id))?.books[0]
    return book && withRequest(bookTitle(mediaType, book))
  }
  const title = await lookupOne(mediaType, id)
  return title && withRequest(title)
}

/** A series or an author with its books, and which of them are requested already. */
export async function groupFor(mediaType: BookMedia, scope: Scope, id: number): Promise<(Group & { requestId: number | null; requested: number[] }) | undefined> {
  const group = await bookGroup(scope, id), row = rowFor(mediaType, id, scope)
  return group && { ...group, requestId: row?.id ?? null, requested: row ? booksOf(row.id).map((b) => b.work_id) : [] }
}

export const suggest = async (term: string, type: MediaType | 'all'): Promise<Suggestion[]> =>
  // without books on All: OpenLibrary is too slow to ask while someone types a movie
  (await find(term, type, ['movie', 'tv'])).slice(0, 8).map(({ mediaType, title, year, poster, tmdbId, tvdbId, workId }) => ({ mediaType, title, year, poster, tmdbId, tvdbId, workId }))

// --- Requests

/** narrator: '' for any. */
const rowFor = (type: MediaType, externalId: number, scope: Scope = 'title', narrator = '') =>
  db().prepare('SELECT * FROM requests WHERE media_type = ? AND scope = ? AND external_id = ? AND narrator = ?').get(type, scope, externalId, narrator) as RequestDbRow | undefined

const problemOf = (id: number) =>
  db().prepare("SELECT summary, status FROM problems WHERE request_id = ? AND status <> 'resolved' ORDER BY id LIMIT 1").get(id) as Pick<Problem, 'summary' | 'status'> | undefined

function reasonFor(r: RequestDbRow, detailed: boolean): string | null {
  // waiting is not Stuck for a podcast: only a Problem is
  if (r.media_type === 'podcast' && !problemOf(r.id)) return null
  const book = isBook(r.media_type)
  const reason = stuckReason(book ? bookFacts(r) : r, downloadsOf(r.id), problemOf(r.id), Date.now(), detailed, isBook(r.media_type) ? PLACE[r.media_type] : undefined)
  const count = reason && booksCount(r)
  return count ? `${count.available} of ${count.total} books are Available. ${reason}` : reason
}

function booksCount(r: RequestDbRow) {
  if (r.scope === 'title') return null
  const books = booksOf(r.id)
  return { available: books.filter((b) => b.available_at !== null).length, total: books.length }
}

function toRow(r: RequestDbRow): RequestRow {
  const downloads = downloadsOf(r.id), status = statusOf(r.available_at, downloads)
  return {
    id: r.id, mediaType: r.media_type, title: r.title, year: r.year, poster: r.poster, seasons: seasonsOf(r),
    author: isBook(r.media_type) ? booksOf(r.id)[0]?.author ?? null : r.media_type === 'podcast' ? podcastOf(r).artist : null, narrator: r.narrator || null, books: booksCount(r),
    status, percent: status === 'downloading' ? percentOf(downloads, r.asked_at) : null,
    requestedBy: r.requested_by, requestedAt: new Date(r.requested_at).toISOString(),
    availableAt: r.available_at === null ? null : new Date(r.available_at).toISOString(), stuckReason: reasonFor(r, false),
    waiting: r.media_type !== 'podcast' || r.available_at !== null ? null : r.added ? 'Waiting for the first episodes.' : 'Waiting to subscribe.',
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

/** narrators: the one chosen for a book, by its workId. A book without one takes any, through LazyLibrarian. */
type BookInput = { mediaType: BookMedia; scope: Scope; id: number; books?: number[]; narrators?: Record<number, string> }

const LOOK_FOR = 60_000

/** Who reads each book of an audiobook title or series, by workId. missing: some take longer than a minute, or failed; what is still being looked up is there the next time. */
export async function narratorsFor(scope: Scope, id: number): Promise<{ names: Record<number, string[]>; missing: boolean }> {
  const group = await bookGroup(scope, id), row = scope === 'title' ? undefined : rowFor('audiobook', id, scope)
  const had = new Set(row ? booksOf(row.id).map((b) => b.work_id) : []), books = (group?.books ?? []).filter((b) => !had.has(b.workId))
  const names: Record<number, string[]> = {}
  let timer: NodeJS.Timeout | undefined
  const all = Promise.all(books.map(async (b) => {
    const found = await narratorsOf({ ...b, series: seriesOf({ scope, title: group!.title }) }).catch((error) => console.error(`[narrators] ${(error as Error).message}`))
    if (found) names[b.workId] = found
  }))
  await Promise.race([all, new Promise<void>((ok) => { timer = setTimeout(ok, LOOK_FOR) })])
  clearTimeout(timer)
  return { names: { ...names }, missing: books.some((b) => !names[b.workId]) }
}

/** Only a narrator that was found can be asked for, in the spelling it was found in. */
async function checkNarrators(group: Group, scope: Scope, books: Group['books'], asked: Record<number, string>): Promise<Map<number, string>> {
  const checked = new Map<number, string>()
  for (const b of books) {
    const name = asked[b.workId]
    if (!name) continue
    const known = await narratorsOf({ ...b, series: seriesOf({ scope, title: group.title }) }).catch((error) => {
      console.error(`[narrators] ${(error as Error).message}`)
      throw new Error('The narrators cannot be looked up right now. Try again in a few minutes.')
    })
    const found = known.find((n) => narratorKey(n) === narratorKey(name))
    if (!found) throw new Error('That narrator is no longer on the list. Load the page again.')
    checked.set(b.workId, found)
  }
  return checked
}

/** One book, or the chosen ones of a series or author; asking again adds the ones that were not chosen before. */
async function createBookRequest(account: Account, { mediaType, scope, id, books: chosen, narrators: asked = {} }: BookInput): Promise<RequestRow> {
  if (!['title', 'series', 'author'].includes(scope) || !Number.isSafeInteger(id) || id < 1) throw new Error('That title is not known.')
  // the Admin's rule: a whole author is fine for ebooks (small files); for audiobooks only the Admin may
  if (mediaType === 'audiobook' && scope === 'author' && account.role !== 'admin') throw new Error('Audiobooks can be requested one book or one series at a time, not a whole author.')
  const named = Object.values(asked).some(Boolean)
  if (named && (mediaType !== 'audiobook' || scope === 'author')) throw new Error('A narrator can only be chosen for one audiobook or a series.')
  const before = rowFor(mediaType, id, scope)
  if (before && scope === 'title' && !named) return toRow(before)
  let group: Group | undefined
  try {
    group = await bookGroup(scope, id)
  } catch (error) {
    console.error(`[requests] ${(error as Error).message}`)
    throw new Error('Books cannot be requested right now. Try again in a few minutes.')
  }
  if (!group) throw new Error('That title is not known.')
  const known = new Set(group.books.map((b) => b.workId))
  if (chosen !== undefined && !(Array.isArray(chosen) && chosen.every((c) => known.has(c)))) throw new Error('That book is not on the list. Load the page again.')
  const books = group.books.filter((b) => (scope === 'title' ? true : chosen ? chosen.includes(b.workId) : b.ticked))
  if (!books.length) throw new Error('Choose at least one book.')
  const narrators = await checkNarrators(group, scope, books, asked), narrator = (scope === 'title' && narrators.get(books[0]!.workId)) || ''

  // no waiting until all of it is written, so two people asking at once cannot get in between
  const now = Date.now()
  const { changes } = db().prepare(`INSERT INTO requests (media_type, scope, external_id, narrator, title, year, poster, requested_by, requested_at, asked_at, added, next_search_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, NULL) ON CONFLICT DO NOTHING`)
    .run(mediaType, scope, id, narrator, group.title, scope === 'title' ? books[0]!.year : null, books.find((b) => b.poster)?.poster ?? null, account.username, now, now)
  const row = rowFor(mediaType, id, scope, narrator)!
  if (row.removing) throw new Error('This Request is being removed. Try again in a minute.')
  const insert = db().prepare('INSERT INTO request_books (request_id, work_id, title, author, year, position, releases_on, narrator) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING')
  const added = books.filter((b) => insert.run(row.id, b.workId, b.title, b.author, b.year, b.position, b.releasesOn, narrators.get(b.workId) ?? null).changes)
  if (changes) logMoment(row.id, 'requested', `Requested by ${account.username}${narrator && `, read by ${narrator}`}`, scope === 'title' ? {} : { books: added.map((b) => b.title) })
  else if (added.length) {
    updateRequest(row.id, { asked_at: now, available_at: null })
    logMoment(row.id, 'requested', `${account.username} added ${added.length} ${added.length === 1 ? 'book' : 'books'}`, { books: added.map((b) => b.title) })
  }
  // owned books show at once; the search checks each again before it hands anything over, so this may fail or take longer
  if (added.length) await Promise.race([attempt(`books the library has for request ${row.id}`, () => markOwned(row.id)), new Promise<void>((ok) => void setTimeout(ok, 8_000).unref())])
  return toRow(requestRow(row.id)!)
}

async function createPodcastRequest(account: Account, id: number, term: unknown): Promise<RequestRow> {
  if (!Number.isSafeInteger(id) || id < 1 || typeof term !== 'string') throw new Error('That title is not known.')
  const before = rowFor('podcast', id)
  if (before) return toRow(before)
  const found = await checkPodcast(term.trim().slice(0, 200), id)
  const now = Date.now()
  // next_search_at null: there is nothing to search for
  const { changes } = db().prepare(`INSERT INTO requests (media_type, external_id, title, poster, podcast, requested_by, requested_at, asked_at, next_search_at)
    VALUES ('podcast', ?, ?, ?, ?, ?, ?, ?, NULL) ON CONFLICT DO NOTHING`)
    .run(id, found.title, found.cover, JSON.stringify(found), account.username, now, now)
  const row = rowFor('podcast', id)!
  if (changes) logMoment(row.id, 'requested', `Requested by ${account.username}`)
  checkSoon()
  return toRow(row)
}

/** Its errors are plain words that can be shown to anyone. The loop does the rest within seconds. */
export async function createRequest(
  account: Account, input: { mediaType: 'movie'; tmdbId: number } | { mediaType: 'tv'; tvdbId: number; seasons?: number[] } | { mediaType: 'podcast'; id: number; term: string } | BookInput,
): Promise<RequestRow> {
  // callers pass on what a browser sent
  if (isBook(input?.mediaType)) return createBookRequest(account, input as BookInput)
  if (input?.mediaType === 'podcast') return createPodcastRequest(account, input.id, input.term)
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
  const says = (ask: () => Promise<unknown>, notice: string) => ask().then(() => [], () => [notice])
  const up = (app: 'radarr' | 'sonarr', notice: string) => says(() => arr(app, 5_000).get('/system/status'), notice)
  const waiting = (type: BookMedia) => !!db().prepare('SELECT 1 FROM requests WHERE media_type = ? AND available_at IS NULL').get(type)
  const notices = await Promise.all([
    connection(5_000).then(
      (status) => (status === 'disconnected' ? ['qBittorrent has no connection, so nothing can download. The VPN can say it is fine all the same.'] : []),
      () => ['qBittorrent is not answering, so nothing can download.']),
    up('radarr', 'Radarr is not answering, so movies are waiting.'),
    up('sonarr', 'Sonarr is not answering, so shows are waiting.'),
    ...(waiting('audiobook') || waiting('ebook') ? [says(() => lazylibrarian.version(5_000), 'LazyLibrarian is not answering, so books are waiting.')] : []),
    ...(waiting('audiobook') ? [says(() => audiobookLibrary(5_000), 'Arrmy cannot read the AudioBooks library of Audiobookshelf, so audiobooks are waiting. Check ABS_API_KEY.')] : []),
    ...(db().prepare('SELECT 1 FROM request_books WHERE narrator IS NOT NULL AND available_at IS NULL').get()
      ? [says(() => filerUp(5_000), 'The filer is not answering, so audiobooks with a chosen narrator cannot be filed.')] : []),
    ...(db().prepare("SELECT 1 FROM requests WHERE media_type = 'podcast' AND available_at IS NULL").get()
      ? [says(() => podcastLibrary(5_000), 'Arrmy cannot read the Podcasts library of Audiobookshelf, so podcasts are waiting.')] : []),
    ...(waiting('ebook') ? [says(() => kavita.version(5_000), 'Kavita is not answering, so ebooks are waiting.')] : []),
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
  if (r.media_type === 'podcast') {
    updateRequest(id, { failed_searches: 0 })
    checkSoon()
  } else if (isBook(r.media_type)) searchBooksNow(id)
  else searchNow(id)
}

const BOOKS_PICKED = 'LazyLibrarian picks the releases of books itself, and Arrmy those of a chosen narrator.'
const NO_RELEASES = 'Audiobookshelf downloads podcast episodes itself: there are no releases to choose.'

/** Drops the downloads that are not moving, or all of them if every one moves. */
export async function tryAnotherRelease(admin: Account, id: number): Promise<void> {
  const r = adminOnly(admin, id)
  if (isBook(r.media_type)) throw new Error(BOOKS_PICKED)
  if (r.media_type === 'podcast') throw new Error(NO_RELEASES)
  audit(admin.username, 'Tried another release', { request: id, title: r.title })
  logMoment(id, 'admin', `${whoAsked(admin)} asked for another release`)
  const active = downloadsOf(id).filter((d) => d.state === 'active')
  const still = active.filter((d) => d.finished_at !== null || d.idle_ms >= STALLED_AFTER || !d.has_metadata)
  for (const d of still.length ? still : active) remove(d, `${whoAsked(admin)} asked for another release`, true)
  searchNow(id)
}

/** The only code that deletes media files. A book or podcast Request is only forgotten: its files, downloads and torrents stay. */
export async function removeRequest(admin: Account, id: number): Promise<void> {
  adminOnly(admin, id)
  // the loop leaves it alone from here on, and lock() waits for what it is doing
  updateRequest(id, { removing: 1 })
  try {
    await lock(id, async () => {
      const r = requestRow(id)
      if (!r) return
      if (isBook(r.media_type) || r.media_type === 'podcast') {
        if (isBook(r.media_type)) await forgetBooks(r)
        resolveProblemsOf(id, 'The Request was removed')
        db().prepare('DELETE FROM requests WHERE id = ?').run(id)
        audit(admin.username, 'Request removed', { request: id, title: r.title, mediaType: r.media_type, requestedBy: r.requested_by, files: 'kept' })
        return
      }
      const hashes = await removeFromApp(r)
      const elsewhere = db().prepare("SELECT 1 FROM downloads WHERE hash = ? AND request_id <> ? AND state <> 'dead'")
      for (const d of downloadsOf(id)) if (d.hash && d.protocol === 'torrent') hashes.add(d.hash)
      // a magnet the Admin pasted stays in qBittorrent: it may have been there before the Request
      const pasted = new Set(downloadsOf(id).filter((d) => d.manual === 'magnet').map((d) => d.hash))
      const mine = [...hashes].filter((hash) => !pasted.has(hash) && !elsewhere.get(hash, id))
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

function notABook(requestId: number) {
  const r = requestRow(requestId)
  if (r && isBook(r.media_type)) throw new Error(BOOKS_PICKED)
  if (r?.media_type === 'podcast') throw new Error(NO_RELEASES)
}

/** A fresh search: every release, with why it was turned down. Takes as long as the indexers do. */
export async function releasesFor(requestId: number): Promise<Release[]> {
  notABook(requestId)
  const { media, seasons } = await ready(requestId)
  const releases: Release[] = []
  for (const season of seasons) releases.push(...(await searchFor(requestId, media, season)))
  return releases
}

/** Grabs this release, turned down or not, in place of what is being downloaded for the same movie or episodes. */
export async function grabRelease(requestId: number, release: Release): Promise<void> {
  notABook(requestId)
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
