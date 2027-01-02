// What people do with Requests: search, request, look, and the Admin's own actions.
import type { Account } from '../accounts.ts'
import { arr } from '../apps/arr.ts'
import { podcastLibrary } from '../apps/abs-podcasts.ts'
import { audiobookLibrary } from '../apps/audiobookshelf.ts'
import { filerUp } from '../apps/filer.ts'
import { HttpError } from '../apps/http.ts'
import { kavita } from '../apps/kavita.ts'
import { lazylibrarian } from '../apps/lazylibrarian.ts'
import { kapowarr } from '../apps/kapowarr.ts'
import { mangarr } from '../apps/mangarr.ts'
import { audit } from '../audit.ts'
import { bookGroup, findGroups, type Group } from '../books/catalog.ts'
import { narratorsOf, releasesOf } from '../books/narrators.ts'
import { searchWorks } from '../books/openlibrary.ts'
import { db } from '../db.ts'
import { type Problem, resolveProblemsOf } from '../problems.ts'
import { notSpinoffs, type Work } from './bookrules.ts'
import { bookFacts, forgetBooks, markOwned, PLACE, searchBooksNow } from './books.ts'
import { type ComicInfo, isComicId } from './comicrules.ts'
import { comicOf, findComics, removeVolume, searchComic } from './comics.ts'
import { narratorKey, narratorsIn } from './editionrules.ts'
import { seriesOf } from './editions.ts'
import { hasHistory } from './history.ts'
import { checkSoon, grab, ready, remove, searchFor } from './loop.ts'
import { findManga, mangaOf, removeSeries, searchManga } from './manga.ts'
import { isMangaId, type MangaInfo } from './mangarules.ts'
import { hasKey, tvPopularity } from '../tmdb.ts'
import { appFor, connection, deleteTorrents, lookup, lookupOne, readHistory, readQueue, readTorrents, type Title } from './media.ts'
import { artistAlbums, artistOf, findMusic, removeAlbums } from './music.ts'
import { checkPodcast, findPodcasts, podcastOf } from './podcasts.ts'
import {
  type BookMedia, CATEGORY, couldGo, type IndexerResult, indexerResults, isBook, leftText, type LogStep, type MediaType, percentOf, secondsLeft, ranked, type Release, type RequestStatus, type Scope, STALLED_AFTER, statusOf, stepsFor, stuckReason, unreleasedNote, queuedNote,
} from './rules.ts'
import {
  addSeasons, type Album, albumsOf, allSteps, attempt, type BookRow, booksOf, type Download, downloadsOf, isLive, itemsOf, lock, logMoment, type RequestDbRow, requestRow, seasonsOf, updateRequest,
} from './store.ts'

export type RequestRow = {
  id: number; mediaType: MediaType; title: string; year: number | null; poster: string | null; seasons: number[] | null
  /** A show whose new seasons are added when they come out. shortcut: optional until safeRequest in src/app/requests/view.ts passes it on, then make it required. */
  follows?: boolean
  /** Of a book Request; books only when it asks for a series or author. */
  author: string | null; narrator: string | null; books: { available: number; total: number } | null
  /** Of a music Request. */
  albums: { available: number; total: number } | null
  /** Of a manga Request, once Mangarr has listed the chapters; of a comic, the released issues. */
  chapters: { available: number; total: number } | null
  status: RequestStatus; percent: number | null; requestedBy: string; requestedAt: string; availableAt: string | null
  /** "About 25 minutes left", while it downloads and qBittorrent has an estimate. */
  left: string | null
  /** Safe for a Requester: no release names, no reasons from the apps. stuck() says more. */
  stuckReason: string | null
  /** Of a podcast, manga or comic that is not Available: what it waits for, in words anyone may read. */
  waiting: string | null
}
export type SearchResult = Title & { request: { id: number; status: RequestStatus; percent: number | null; seasons: number[] | null } | null }
export type Suggestion = Pick<Title, 'mediaType' | 'title' | 'year' | 'poster' | 'tmdbId' | 'tvdbId' | 'workId' | 'mbid' | 'albumMbid'>
export { findGroups }

// --- Search

const podcastTitle = (p: Awaited<ReturnType<typeof findPodcasts>>[number]): Title => ({
  // workId carries the iTunes id
  mediaType: 'podcast', title: p.title, year: null, poster: p.cover, workId: p.itunesId, author: p.artist, owned: p.owned, overview: '', tmdbId: null, tvdbId: null, seasons: null,
  backdrop: null, rating: null, runtime: null, genres: p.genres, trailer: null,
})

const mangaTitle = (m: MangaInfo & { owned?: boolean }): Title => ({
  // workId carries the MangaUpdates id
  mediaType: 'manga', title: m.title, year: m.year, poster: m.cover, workId: m.id, owned: m.owned, about: m.about, overview: m.overview, tmdbId: null, tvdbId: null, seasons: null,
  backdrop: null, rating: null, runtime: null, genres: m.genres, trailer: null,
})

const comicTitle = (c: ComicInfo & { owned?: boolean }): Title => ({
  // workId carries the ComicVine volume id
  mediaType: 'comic', title: c.title, year: c.year, poster: c.cover, workId: c.id, author: c.publisher, owned: c.owned, about: c.about, overview: c.overview, tmdbId: null, tvdbId: null, seasons: null,
  backdrop: null, rating: null, runtime: null, genres: [], trailer: null,
})

const bookTitle = (mediaType: BookMedia, w: Pick<Work, 'workId' | 'title' | 'author' | 'year' | 'poster'>): Title => ({
  mediaType, title: w.title, year: w.year, poster: w.poster, workId: w.workId, author: w.author, overview: '', tmdbId: null, tvdbId: null, seasons: null,
  backdrop: null, rating: null, runtime: null, genres: [], trailer: null,
})

/** Shows with TMDB's popularity, matched by TMDB id. Without TMDB's answer they have none. */
async function lookupShows(term: string): Promise<Title[]> {
  const none = new Map<number, number>()
  const [found, popular] = await Promise.all([lookup('tv', term), hasKey() ? tvPopularity(term).catch(() => none) : none])
  return found.map((t) => ({ ...t, popularity: popular.get(t.tmdbId ?? 0) }))
}

const found = new Map<string, { at: number; titles: Promise<Title[]> }>()

/** Every Media Type's results as one list, the likeliest first. A source that is down only drops its own. */
function find(term: string, type: MediaType | 'all', all: MediaType[]): Promise<Title[]> {
  const text = term.trim().slice(0, 200)
  if (text.length < 2) return Promise.resolve([])
  const types = type === 'all' ? all : [type]
  // only Movies and TV: the other sources say what the library holds already, which must not be half a minute old
  if (!types.every((t) => t === 'movie' || t === 'tv')) return ask(text, types, () => {})
  // the suggestions ask what the search asks a moment later: half a minute of memory answers the second at once
  const key = `${types} ${text.toLowerCase()}`, hit = found.get(key)
  if (hit && Date.now() - hit.at < 30_000) return hit.titles
  const titles = ask(text, types, () => found.delete(key))
  // what was found is what its page shows: opening one asks Radarr or Sonarr nothing
  void titles.then((list) => list.forEach((t) => {
    const id = t.mediaType === 'movie' ? t.tmdbId : t.tvdbId
    if (id) remember(`${t.mediaType} ${id}`, Promise.resolve(t))
  }))
  found.delete(key)
  found.set(key, { at: Date.now(), titles })
  if (found.size > 100) found.delete(found.keys().next().value!)
  return titles
}

/** failed: called when a source did not answer, so that its gap is not remembered. */
async function ask(text: string, types: MediaType[], failed: () => void): Promise<Title[]> {
  // one question for audiobooks and ebooks: OpenLibrary's works are both
  const works = types.some(isBook) ? searchWorks(text).then(notSpinoffs) : Promise.resolve([])
  const lists = await Promise.all(types.map((t) => (isBook(t) ? works.then((list) => list.slice(0, 30).map((w) => bookTitle(t, w)))
    : t === 'podcast' ? findPodcasts(text).then((list) => list.slice(0, 30).map(podcastTitle))
    : t === 'manga' ? findManga(text).then((list) => list.slice(0, 30).map(mangaTitle))
    : t === 'comic' ? findComics(text).then((list) => list.slice(0, 30).map(comicTitle))
    : t === 'music' ? findMusic(text).then((list) => list.slice(0, 30))
    : t === 'tv' ? lookupShows(text)
    : lookup(t, text)).catch((error) => {
    console.error(`[requests] ${(error as Error).message}`)
    failed()
    return []
  })))
  return ranked(text, lists)
}

function withRequest(title: Title): SearchResult {
  if (isBook(title.mediaType)) {
    // the Request may be for its series or author
    const book = db().prepare(`SELECT b.* FROM request_books b JOIN requests r ON r.id = b.request_id
      WHERE r.media_type = ? AND b.work_id = ? ORDER BY r.scope <> 'title', b.id LIMIT 1`).get(title.mediaType, title.workId!) as BookRow | undefined
    const downloads = book ? downloadsOf(book.request_id).filter((d) => itemsOf(d).includes(book.id)) : []
    return { ...title, request: book ? { id: book.request_id, status: statusOf(book.available_at, downloads), percent: null, seasons: null } : null }
  }
  if (title.mediaType === 'music') {
    const artist = artistRow(title.mbid!)
    // an album that was not chosen is not requested, whatever else of the artist is
    const found = artist && (!title.albumMbid || albumsOf(artist).some((a) => a.mbid === title.albumMbid)) ? toRow(artist) : undefined
    return { ...title, request: found ? { id: found.id, status: found.status, percent: found.percent, seasons: null } : null }
  }
  const row = rowFor(title.mediaType, (title.mediaType === 'movie' ? title.tmdbId : title.mediaType === 'tv' ? title.tvdbId : title.workId)!)
  const request = row && toRow(row)
  return { ...title, request: request ? { id: request.id, status: request.status, percent: request.percent, seasons: request.seasons } : null }
}

export const search = async (term: string, type: MediaType | 'all'): Promise<SearchResult[]> =>
  (await find(term, type, ['movie', 'tv'])).map(withRequest) // 'all' is the Movies & TV tab, the one a search opens on

/** One title by its id in the app, for its own page. term: a podcast or manga is only found by searching again for what found it. */
export async function titleFor(mediaType: MediaType, id: number, term = ''): Promise<SearchResult | undefined> {
  if (mediaType === 'podcast') {
    const found = (await findPodcasts(term)).find((p) => p.itunesId === id)
    return found && withRequest(podcastTitle(found))
  }
  if (mediaType === 'manga') {
    const found = (await findManga(term)).find((m) => m.id === id)
    return found && withRequest(mangaTitle(found))
  }
  if (mediaType === 'comic') {
    const found = isComicId(id) ? (await findComics(`cv:${id}`)).find((c) => c.id === id) : undefined
    return found && withRequest(comicTitle(found))
  }
  if (isBook(mediaType)) {
    const book = (await bookGroup('title', id))?.books[0]
    return book && withRequest(bookTitle(mediaType, book))
  }
  const title = await lookedUp(mediaType, id)
  return title && withRequest(title)
}

const looked = new Map<string, { at: number; title: Promise<Title | undefined> }>()

/** A movie or show as Radarr or Sonarr describe it, remembered for 10 minutes: a title's page asked again at every visit, which took a second. */
function lookedUp(mediaType: MediaType, id: number) {
  const key = `${mediaType} ${id}`, hit = looked.get(key)
  if (hit && Date.now() - hit.at < 600_000) return hit.title
  const title = lookupOne(mediaType, id)
  // not an unknown title or an app that is down: the next visit asks again
  title.then((t) => t || looked.delete(key), () => looked.delete(key))
  remember(key, title)
  return title
}

function remember(key: string, title: Promise<Title | undefined>) {
  looked.delete(key)
  looked.set(key, { at: Date.now(), title })
  if (looked.size > 500) looked.delete(looked.keys().next().value!)
}

/** A series or an author with its books, and which of them are requested already. */
export async function groupFor(mediaType: BookMedia, scope: Scope, id: number): Promise<(Group & { requestId: number | null; requested: number[] }) | undefined> {
  const group = await bookGroup(scope, id), row = rowFor(mediaType, id, scope)
  return group && { ...group, requestId: row?.id ?? null, requested: row ? booksOf(row.id).map((b) => b.work_id) : [] }
}

export const suggest = async (term: string, type: MediaType | 'all'): Promise<Suggestion[]> =>
  // without books on All: OpenLibrary is too slow to ask while someone types a movie. No comics at all: ComicVine counts every question
  (type === 'comic' ? [] : await find(term, type, ['movie', 'tv'])).slice(0, 8)
    .map(({ mediaType, title, year, poster, tmdbId, tvdbId, workId, mbid, albumMbid }) => ({ mediaType, title, year, poster, tmdbId, tvdbId, workId, mbid, albumMbid }))

// --- Requests

/** narrator: '' for any. */
const rowFor = (type: MediaType, externalId: number, scope: Scope = 'title', narrator = '') =>
  db().prepare('SELECT * FROM requests WHERE media_type = ? AND scope = ? AND external_id = ? AND narrator = ?').get(type, scope, externalId, narrator) as RequestDbRow | undefined

const artistRow = (mbid: string) => db().prepare("SELECT * FROM requests WHERE media_type = 'music' AND mbid = ?").get(mbid) as RequestDbRow | undefined

const problemOf = (id: number) =>
  db().prepare("SELECT summary, status FROM problems WHERE request_id = ? AND status <> 'resolved' ORDER BY id LIMIT 1").get(id) as Pick<Problem, 'summary' | 'status'> | undefined

/** downloads and books: when the caller has read them already. */
function reasonFor(r: RequestDbRow, detailed: boolean, downloads?: Download[], books?: BookRow[]): string | null {
  // never Stuck, and most of a long list is Available: nothing is read for those
  if (r.available_at !== null) return null
  const problem = problemOf(r.id)
  // waiting is not Stuck for a podcast: only a Problem is
  if ((r.media_type === 'podcast' || r.media_type === 'manga' || r.media_type === 'comic') && !problem) return null
  if (isBook(r.media_type)) books ??= booksOf(r.id)
  const reason = stuckReason(isBook(r.media_type) ? bookFacts(r, books) : r, downloads ?? downloadsOf(r.id), problem, Date.now(), detailed, isBook(r.media_type) ? PLACE[r.media_type] : undefined)
  const count = reason && booksCount(r, books)
  if (count) return `${count.available} of ${count.total} books are Available. ${reason}`
  const albums = reason && albumsCount(r)
  return albums && albums.total > 1 ? `${albums.available} of ${albums.total} albums are Available. ${reason}` : reason
}

function albumsCount(r: RequestDbRow) {
  if (r.media_type !== 'music') return null
  const albums = albumsOf(r)
  return { available: albums.filter((a) => a.available).length, total: albums.length }
}

function booksCount(r: RequestDbRow, books?: BookRow[]) {
  if (r.scope === 'title') return null
  books ??= booksOf(r.id)
  return { available: books.filter((b) => b.available_at !== null).length, total: books.length }
}

/** A manga's status and count come from Mangarr, as last read. */
function mangaRow(r: RequestDbRow) {
  const { have, total, downloading } = mangaOf(r)
  const status: RequestStatus = r.available_at !== null ? 'available' : downloading ? 'downloading' : 'requested'
  return {
    status, percent: status === 'downloading' ? Math.floor((100 * Math.min(have, total)) / Math.max(total, 1)) : null,
    chapters: total ? { available: have, total } : null,
    waiting: status !== 'requested' ? null : r.added ? 'Looking for chapters.' : 'Waiting to start.',
  }
}

/** As a manga's, from Kapowarr. */
function comicRow(r: RequestDbRow) {
  const { have, total, downloading, publisher } = comicOf(r)
  const status: RequestStatus = r.available_at !== null ? 'available' : downloading ? 'downloading' : 'requested'
  return {
    status, percent: status === 'downloading' ? Math.floor((100 * Math.min(have, total)) / Math.max(total, 1)) : null,
    author: publisher, chapters: total ? { available: have, total } : null,
    waiting: status !== 'requested' ? null : !r.added ? 'Waiting to start.' : total ? 'Looking for issues.' : 'Waiting for the first issue to come out.',
  }
}

function toRow(r: RequestDbRow): RequestRow {
  const downloads = downloadsOf(r.id), status = statusOf(r.available_at, downloads), books = isBook(r.media_type) ? booksOf(r.id) : undefined
  const row: RequestRow = {
    id: r.id, mediaType: r.media_type, title: r.title, year: r.year, poster: r.poster, seasons: seasonsOf(r), follows: r.follow === 1,
    author: books ? books[0]?.author ?? null : r.media_type === 'podcast' ? podcastOf(r).artist : null, narrator: r.narrator || null, books: booksCount(r, books), albums: albumsCount(r), chapters: null,
    status, percent: status === 'downloading' ? percentOf(downloads, r.asked_at) : null, left: status === 'downloading' ? leftText(secondsLeft(downloads)) : null,
    requestedBy: r.requested_by, requestedAt: new Date(r.requested_at).toISOString(),
    availableAt: r.available_at === null ? null : new Date(r.available_at).toISOString(), stuckReason: reasonFor(r, false, downloads, books),
    waiting: r.media_type !== 'podcast' ? unreleasedNote(books ? bookFacts(r, books) : r) ?? queuedNote(downloads) : r.available_at !== null ? null : r.added ? 'Waiting for the first episodes.' : 'Waiting to subscribe.',
  }
  return r.media_type === 'manga' ? { ...row, ...mangaRow(r) } : r.media_type === 'comic' ? { ...row, ...comicRow(r) } : row
}

/** Newest first. limit: only that many, all by default. */
export const listRequests = (limit = -1): RequestRow[] =>
  (db().prepare('SELECT * FROM requests ORDER BY requested_at DESC, id DESC LIMIT ?').all(limit) as RequestDbRow[]).map(toRow)

export function getRequest(id: number): RequestRow | null {
  const row = requestRow(id)
  return row ? toRow(row) : null
}

export const requestLog = (id: number, viewer: Account): LogStep[] => stepsFor(allSteps(id), viewer.role)
export { stepTimes } from './store.ts'

/** Each album of a music Request and where it stands. */
export function albumStates(requestId: number): (Pick<Album, 'mbid' | 'title' | 'year'> & { state: string })[] {
  const r = requestRow(requestId), downloads = downloadsOf(requestId).filter((d) => d.state === 'active')
  return (r ? albumsOf(r) : []).map(({ mbid, title, year, id, available }) => {
    const download = downloads.find((d) => id !== undefined && itemsOf(d).includes(id))
    return { mbid, title, year, state: available ? 'Available' : download ? `Downloading ${Math.floor(download.progress * 100)}%` : 'Requested' }
  })
}

export type ChoosableAlbum = Awaited<ReturnType<typeof artistAlbums>>[number] & { requested: boolean }

/** An artist for its page: the albums and EPs, and which are requested or in the library. */
export async function artistFor(mbid: string): Promise<{ title: Title; albums: ChoosableAlbum[]; requestId: number | null } | undefined> {
  const [title, albums] = await Promise.all([artistOf(mbid), artistAlbums(mbid)])
  const row = artistRow(mbid), requested = new Set(row ? albumsOf(row).map((a) => a.mbid) : [])
  return title && { title, albums: albums.map((a) => ({ ...a, requested: requested.has(a.mbid) })), requestId: row?.id ?? null }
}

/** The most albums that can be asked for at once. */
const MAX_ALBUMS = 200
const MBID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const isMbid = (x: unknown): x is string => typeof x === 'string' && MBID.test(x)

/** Chosen albums of one artist; asking again adds the ones that were not chosen before. */
async function createMusicRequest(account: Account, mbid: unknown, chosen: unknown): Promise<RequestRow> {
  if (!isMbid(mbid)) throw new Error('That title is not known.')
  if (!Array.isArray(chosen) || !chosen.length) throw new Error('Choose at least one album.')
  if (chosen.length > MAX_ALBUMS) throw new Error(`At most ${MAX_ALBUMS} albums can be requested at once.`)
  if (!chosen.every(isMbid)) throw new Error('That album is not on the list. Load the page again.')
  let found: Awaited<ReturnType<typeof artistFor>>
  try {
    found = await artistFor(mbid)
  } catch (error) {
    console.error(`[requests] ${(error as Error).message}`)
    throw new Error('Requests are not working right now. Try again in a few minutes.')
  }
  if (!found) throw new Error('That title is not known.')
  const known = new Map(found.albums.map((a) => [a.mbid, a]))
  if (!chosen.every((c) => known.has(c))) throw new Error('That album is not on the list. Load the page again.')

  // no waiting from here on, so two people asking at once cannot get in between
  const row = artistRow(mbid), had = row ? albumsOf(row) : []
  if (row?.removing) throw new Error('This artist is being removed. Try again in a minute.')
  const added: Album[] = [...new Set(chosen)].filter((c) => !had.some((a) => a.mbid === c)).map((c) => known.get(c)!)
    .filter((a) => !a.available).map(({ mbid, title, year }) => ({ mbid, title, year }))
  if (!added.length) {
    if (row) return toRow(row)
    throw new Error('Those albums are in the library already.')
  }
  const now = Date.now(), albums = JSON.stringify([...had, ...added]), titles = added.map((a) => a.title)
  if (!row) {
    const { lastInsertRowid } = db().prepare(`INSERT INTO requests (media_type, external_id, mbid, albums, title, poster, requested_by, requested_at, asked_at)
      VALUES ('music', 0, ?, ?, ?, ?, ?, ?, ?)`).run(mbid, albums, found.title.title, found.title.poster, account.username, now, now)
    logMoment(Number(lastInsertRowid), 'requested', `Requested by ${account.username}`, { albums: titles })
  } else {
    updateRequest(row.id, {
      albums, asked_at: now, available_at: null, added: 0, phase: 'missing', next_search_at: 0, empty_searches: 0, failed_searches: 0, plex_tries: 0, plex_tried_at: null,
    })
    logMoment(row.id, 'requested', `${account.username} added ${added.length} ${added.length === 1 ? 'album' : 'albums'}`, { albums: titles })
  }
  checkSoon()
  return toRow(artistRow(mbid)!)
}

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
    const found = await releasesOf({ ...b, series: seriesOf({ scope, title: group!.title }) }).catch((error) => console.error(`[narrators] ${(error as Error).message}`))
    if (!found) return
    const read = narratorsIn(found.releases.filter((r) => r.acceptable))
    // none found while a source did not answer is not "nobody reads it"
    if (read.length || !found.failed.length) names[b.workId] = read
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
  let added: typeof books
  // one commit for a whole author's books; COMMIT also after a failure, which keeps what was written
  db().exec('BEGIN IMMEDIATE')
  try {
    added = books.filter((b) => insert.run(row.id, b.workId, b.title, b.author, b.year, b.position, b.releasesOn, narrators.get(b.workId) ?? null).changes)
  } finally {
    db().exec('COMMIT')
  }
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

/** The series as the search has it now, so nothing of it comes from a browser. */
async function createMangaRequest(account: Account, id: number, term: unknown): Promise<RequestRow> {
  if (!isMangaId(id) || typeof term !== 'string') throw new Error('That title is not known.')
  const before = rowFor('manga', id)
  if (before) return toRow(before)
  let found: Awaited<ReturnType<typeof findManga>>[number] | undefined
  try {
    found = (await findManga(term.trim().slice(0, 200))).find((m) => m.id === id)
  } catch (error) {
    console.error(`[requests] ${(error as Error).message}`)
    throw new Error('Manga cannot be requested right now. Try again in a few minutes.')
  }
  if (!found) throw new Error('That manga is not in the search results any more. Search again.')
  if (found.owned) throw new Error('That manga is in the library already.')
  const { owned, ...info } = found, now = Date.now()
  // next_search_at null: Mangarr does the searching
  const { changes } = db().prepare(`INSERT INTO requests (media_type, external_id, title, year, poster, manga, requested_by, requested_at, asked_at, next_search_at)
    VALUES ('manga', ?, ?, ?, ?, ?, ?, ?, ?, NULL) ON CONFLICT DO NOTHING`)
    .run(id, info.title, info.year, info.cover, JSON.stringify({ ...info, have: 0, total: 0, downloading: false, started: false, seen: '', movedAt: now }), account.username, now, now)
  const row = rowFor('manga', id)!
  if (changes) logMoment(row.id, 'requested', `Requested by ${account.username}`)
  checkSoon()
  return toRow(row)
}

/** The volume as ComicVine has it now, so nothing of it comes from a browser. */
async function createComicRequest(account: Account, id: number): Promise<RequestRow> {
  if (!isComicId(id)) throw new Error('That title is not known.')
  const before = rowFor('comic', id)
  if (before) return toRow(before)
  let found: Awaited<ReturnType<typeof findComics>>[number] | undefined
  try {
    found = (await findComics(`cv:${id}`)).find((c) => c.id === id)
  } catch (error) {
    console.error(`[requests] ${(error as Error).message}`)
    throw new Error('Comics cannot be requested right now. Try again in a few minutes.')
  }
  if (!found) throw new Error('That title is not known.')
  if (found.owned) throw new Error('That comic is in the library already.')
  const { owned, ...info } = found, now = Date.now()
  // next_search_at null: Kapowarr does the searching
  const { changes } = db().prepare(`INSERT INTO requests (media_type, external_id, title, year, poster, comic, requested_by, requested_at, asked_at, next_search_at)
    VALUES ('comic', ?, ?, ?, ?, ?, ?, ?, ?, NULL) ON CONFLICT DO NOTHING`)
    .run(id, info.title, info.year, info.cover, JSON.stringify({ ...info, have: 0, total: 0, downloading: false, started: false, seen: '', movedAt: now, searched: now, searches: 0 }), account.username, now, now)
  const row = rowFor('comic', id)!
  if (changes) logMoment(row.id, 'requested', `Requested by ${account.username}`)
  checkSoon()
  return toRow(row)
}

/** Its errors are plain words that can be shown to anyone. The loop does the rest within seconds. */
export async function createRequest(
  account: Account, input: { mediaType: 'movie'; tmdbId: number } | { mediaType: 'tv'; tvdbId: number; seasons?: number[]; follow?: boolean } | { mediaType: 'podcast' | 'manga'; id: number; term: string } | { mediaType: 'comic'; id: number } | { mediaType: 'music'; mbid: string; albums: string[] } | BookInput,
): Promise<RequestRow> {
  // callers pass on what a browser sent
  if (isBook(input?.mediaType)) return createBookRequest(account, input as BookInput)
  if (input?.mediaType === 'podcast') return createPodcastRequest(account, input.id, input.term)
  if (input?.mediaType === 'manga') return createMangaRequest(account, input.id, input.term)
  if (input?.mediaType === 'comic') return createComicRequest(account, input.id)
  if (input?.mediaType === 'music') return createMusicRequest(account, input.mbid, input.albums)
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

  let seasons: number[] | null = null, follow = false
  if (input.mediaType === 'tv') {
    const all = title.seasons!
    seasons = input.seasons === undefined ? all.filter((s) => s > 0) : Array.isArray(input.seasons) ? [...new Set(input.seasons)].sort((a, b) => a - b) : []
    follow = input.follow === true
    if (!seasons.length) throw new Error('Choose at least one season.')
    if (!seasons.every((s) => all.includes(s))) throw new Error('This show does not have that season.')
  }

  // no waiting from here on, so two people asking at once cannot get in between
  const now = Date.now()
  const { changes } = db().prepare(`INSERT INTO requests (media_type, external_id, title, year, poster, seasons, follow, requested_by, requested_at, asked_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`)
    .run(type, externalId, title.title, title.year, title.poster, seasons && JSON.stringify(seasons), Number(follow), account.username, now, now)
  const row = rowFor(type, externalId)!
  if (changes) {
    logMoment(row.id, 'requested', `Requested by ${account.username}`, seasons ? { seasons } : {})
  } else if (seasons) {
    if (row.removing) throw new Error('This show is being removed. Try again in a minute.')
    const had = seasonsOf(row)!
    const added = seasons.filter((s) => !had.includes(s))
    if (added.length) addSeasons(row, added, `${account.username} added ${seasonList(added)}`)
    // only ever turned on here: adding one season does not say the others are no longer wanted
    if (follow) updateRequest(row.id, { follow: 1 })
  }
  return toRow(requestRow(row.id)!)
}

// --- The Stuck list

export async function stuck(): Promise<{ notices: string[]; requests: { request: RequestRow; reason: string }[] }> {
  const says = (ask: () => Promise<unknown>, notice: string) => ask().then(() => [], () => [notice])
  const up = (app: 'radarr' | 'sonarr' | 'lidarr', notice: string) => says(() => arr(app, 5_000).get('/system/status'), notice)
  const waiting = (type: BookMedia | 'music') => !!db().prepare('SELECT 1 FROM requests WHERE media_type = ? AND available_at IS NULL').get(type)
  const audiobooks = waiting('audiobook'), ebooks = waiting('ebook')
  const notices = await Promise.all([
    connection(5_000).then(
      (status) => (status === 'disconnected' ? ['qBittorrent has no connection, so nothing can download. The VPN can say it is fine all the same.'] : []),
      () => ['qBittorrent is not answering, so nothing can download.']),
    up('radarr', 'Radarr is not answering, so movies are waiting.'),
    up('sonarr', 'Sonarr is not answering, so shows are waiting.'),
    ...(waiting('music') ? [up('lidarr', 'Lidarr is not answering, so music is waiting.')] : []),
    ...(audiobooks || ebooks ? [says(() => lazylibrarian.version(5_000), 'LazyLibrarian is not answering, so books are waiting.')] : []),
    ...(audiobooks ? [says(() => audiobookLibrary(5_000), 'Arrmy cannot read the AudioBooks library of Audiobookshelf, so audiobooks are waiting. Check ABS_API_KEY.')] : []),
    ...(db().prepare('SELECT 1 FROM request_books WHERE narrator IS NOT NULL AND available_at IS NULL').get()
      ? [says(() => filerUp(5_000), 'The filer is not answering, so audiobooks with a chosen narrator cannot be filed.')] : []),
    ...(db().prepare("SELECT 1 FROM requests WHERE media_type = 'podcast' AND available_at IS NULL").get()
      ? [says(() => podcastLibrary(5_000), 'Arrmy cannot read the Podcasts library of Audiobookshelf, so podcasts are waiting.')] : []),
    ...(db().prepare("SELECT 1 FROM requests WHERE media_type = 'manga' AND available_at IS NULL").get()
      ? [says(() => mangarr(5_000).get('/system/status'), 'Mangarr is not answering, so manga is waiting.')] : []),
    ...(db().prepare("SELECT 1 FROM requests WHERE media_type = 'comic' AND available_at IS NULL").get()
      ? [says(() => kapowarr(5_000).get('/system/about'), 'Kapowarr is not answering, so comics are waiting.')] : []),
    ...(ebooks ? [says(() => kavita.version(5_000), 'Kavita is not answering, so ebooks are waiting.')] : []),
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

// --- What could go, and how the indexers did

export type CouldGo = { id: number; mediaType: 'movie' | 'tv'; title: string; year: number | null; poster: string | null; bytes: number; availableAt: number; lastWatched: number | null; keptAt: number | null }

/** Movies and shows nobody has played for long, largest first. bytes: of the whole show, also where Remove would leave seasons nobody requested. Empty while no play was ever recorded: "never watched" would be a guess. */
let sizesKept: { at: number; sizes: ReturnType<typeof readSizes> } | undefined

async function readSizes() {
  const [movies, shows] = await Promise.all([
    arr('radarr', 5_000).get<{ id: number; sizeOnDisk?: number }[]>('/movie'),
    arr('sonarr', 5_000).get<{ id: number; statistics?: { sizeOnDisk?: number } }[]>('/series'),
  ])
  return { movie: new Map(movies.map((m) => [m.id, m.sizeOnDisk ?? 0])), tv: new Map(shows.map((s) => [s.id, s.statistics?.sizeOnDisk ?? 0])) }
}

/** What each movie and show takes on disk, as Radarr and Sonarr said up to 5 minutes ago: both whole libraries were fetched at every view of the Admin page. */
function librarySizes() {
  if (sizesKept && Date.now() - sizesKept.at < 300_000) return sizesKept.sizes
  const sizes = readSizes()
  sizes.catch(() => { if (sizesKept?.sizes === sizes) sizesKept = undefined }) // a failure is asked again next time
  sizesKept = { at: Date.now(), sizes }
  return sizes
}

export async function couldGoList(now = Date.now()): Promise<CouldGo[]> {
  if (!hasHistory()) return []
  const rows = db().prepare(`SELECT id, title, year, poster, media_type AS mediaType, app_id, available_at AS availableAt,
      (SELECT at FROM keeps k WHERE k.request_id = r.id) AS keptAt,
      (SELECT max(watched_at) FROM plays p WHERE p.media_type = r.media_type AND p.external_id = r.external_id) AS lastWatched
    FROM requests r WHERE media_type IN ('movie', 'tv') AND available_at IS NOT NULL AND app_id IS NOT NULL AND NOT removing`).all() as (Omit<CouldGo, 'bytes'> & { app_id: number })[]
  if (!rows.length) return []
  const sizes = await librarySizes()
  return couldGo(rows.map(({ app_id, ...r }) => ({ ...r, bytes: sizes[r.mediaType].get(app_id) ?? 0 })), now)
}

/** "Keep" on the Leaving soon page: the title counts as played now. False for a Request that is not an Available movie or show. */
export function keepRequest(account: Account, id: number, now = Date.now()): boolean {
  return db().prepare(`INSERT OR REPLACE INTO keeps (request_id, account_id, at)
    SELECT id, ?, ? FROM requests WHERE id = ? AND media_type IN ('movie', 'tv') AND available_at IS NOT NULL AND NOT removing`).run(account.id, now, id).changes > 0
}

/**
 * How each indexer's releases ended.
 * shortcut: Remove deletes a Request's downloads, so they are forgotten here; a table of its own once these numbers decide anything.
 */
export const indexersSeen = (): IndexerResult[] =>
  indexerResults(db().prepare("SELECT indexer, state, forced, reason FROM downloads WHERE indexer IS NOT NULL AND manual IS NULL AND state IN ('imported', 'dead')").all() as Parameters<typeof indexerResults>[0])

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
  } else if (r.media_type === 'manga') {
    await searchManga(r)
    checkSoon()
  } else if (r.media_type === 'comic') {
    await searchComic(r)
    checkSoon()
  } else if (isBook(r.media_type)) searchBooksNow(id)
  else searchNow(id)
}

const BOOKS_PICKED = 'LazyLibrarian picks the releases of books itself, and Arrmy those of a chosen narrator.'
const NO_RELEASES = 'Audiobookshelf downloads podcast episodes itself: there are no releases to choose.'
const MANGA_PICKED = 'Mangarr picks the releases of manga itself: there are none to choose.'
const COMICS_PICKED = 'Kapowarr picks the releases of comics itself: there are none to choose.'

/** -1, not 0: finishing a season never turns it on again, asking for it does. */
export async function stopFollowing(admin: Account, id: number): Promise<void> {
  const r = adminOnly(admin, id)
  if (r.media_type !== 'tv') throw new Error('Only a show gets new seasons.')
  updateRequest(id, { follow: -1 })
  audit(admin.username, 'Stopped following', { request: id, title: r.title })
  logMoment(id, 'admin', `${whoAsked(admin)} stopped new seasons from being added`)
}

/** Drops the downloads that are not moving, or all of them if every one moves. */
export async function tryAnotherRelease(admin: Account, id: number): Promise<void> {
  const r = adminOnly(admin, id)
  if (isBook(r.media_type)) throw new Error(BOOKS_PICKED)
  if (r.media_type === 'podcast') throw new Error(NO_RELEASES)
  if (r.media_type === 'manga') throw new Error(MANGA_PICKED)
  if (r.media_type === 'comic') throw new Error(COMICS_PICKED)
  audit(admin.username, 'Tried another release', { request: id, title: r.title })
  logMoment(id, 'admin', `${whoAsked(admin)} asked for another release`)
  const active = downloadsOf(id).filter((d) => d.state === 'active')
  const still = active.filter((d) => d.finished_at !== null || d.idle_ms >= STALLED_AFTER || !d.has_metadata)
  for (const d of still.length ? still : active) remove(d, `${whoAsked(admin)} asked for another release`, true)
  searchNow(id)
}

/** The torrents' hashes: what goes, and what stays because it holds something outside this Request too. */
type Dropped = { hashes: Set<string>; keep: Set<string> }

/**
 * Once they are unmonitored: drops what the app is downloading for these items. artistId: of music, where one torrent can
 * bring a whole discography, so one holding other albums is left alone.
 */
async function dropDownloads(type: MediaType, ours: Set<number>, artistId?: number): Promise<Dropped> {
  const queue = await readQueue(type), others = artistId === undefined ? [] : [...queue, ...await readHistory(type, artistId)]
  const keep = new Set(others.flatMap((x) => (x.hash && !ours.has(x.itemId) ? [x.hash] : [])))
  const mine = new Map(queue.filter((q) => ours.has(q.itemId) && !keep.has(q.hash)).map((q) => [q.hash, q]))
  for (const q of mine.values()) await arr(appFor(type)).del(`/queue/${q.id}?removeFromClient=true&blocklist=false&skipRedownload=true`).catch(gone)
  return { hashes: new Set(mine.keys()), keep }
}

/** The only code that deletes media files. A book or podcast Request is only forgotten: its files, downloads and torrents stay. A manga's series leaves Mangarr and a comic's volume Kapowarr; their files stay. */
export async function removeRequest(admin: Account, id: number): Promise<void> {
  adminOnly(admin, id)
  // the loop leaves it alone from here on, and lock() waits for what it is doing
  updateRequest(id, { removing: 1 })
  try {
    await lock(id, async () => {
      const r = requestRow(id)
      if (!r) return
      if (isBook(r.media_type) || r.media_type === 'podcast' || r.media_type === 'manga' || r.media_type === 'comic') {
        if (isBook(r.media_type)) await forgetBooks(r)
        if (r.media_type === 'manga') await removeSeries(r)
        if (r.media_type === 'comic') await removeVolume(r)
        resolveProblemsOf(id, 'The Request was removed')
        db().prepare('DELETE FROM requests WHERE id = ?').run(id)
        audit(admin.username, 'Request removed', { request: id, title: r.title, mediaType: r.media_type, requestedBy: r.requested_by, files: 'kept' })
        return
      }
      const { hashes, keep } = await removeFromApp(r)
      const elsewhere = db().prepare("SELECT 1 FROM downloads WHERE hash = ? AND request_id <> ? AND state <> 'dead'")
      for (const d of downloadsOf(id)) if (d.hash && d.protocol === 'torrent') hashes.add(d.hash)
      // a magnet the Admin pasted stays in qBittorrent: it may have been there before the Request
      const pasted = new Set(downloadsOf(id).filter((d) => d.manual === 'magnet').map((d) => d.hash))
      const mine = [...hashes].filter((hash) => !pasted.has(hash) && !keep.has(hash) && !elsewhere.get(hash, id))
      const torrents = mine.length ? (await readTorrents(mine)).filter((t) => t.category === CATEGORY[r.media_type]) : []
      if (torrents.length) await deleteTorrents(torrents)
      resolveProblemsOf(id, 'The Request was removed')
      db().prepare('DELETE FROM requests WHERE id = ?').run(id)
      audit(admin.username, 'Request removed', {
        request: id, title: r.title, year: r.year, mediaType: r.media_type, seasons: seasonsOf(r), requestedBy: r.requested_by, torrents: torrents.length,
        ...(r.media_type === 'music' && { albums: albumsOf(r).map((a) => a.title) }),
      })
    })
  } catch (error) {
    updateRequest(id, { removing: 0 })
    throw error
  }
}

const gone = (error: unknown) => { if (!(error instanceof HttpError && error.status === 404)) throw error }

/** Takes the title and its files out of Radarr, Sonarr or Lidarr; the hashes of what it was downloading. */
async function removeFromApp(r: RequestDbRow): Promise<Dropped> {
  const nothing: Dropped = { hashes: new Set(), keep: new Set() }
  if (r.media_type === 'music') return await removeAlbums(r, (artistId, ours) => dropDownloads('music', ours, artistId)) ?? nothing
  const movie = r.media_type === 'movie', api = arr(appFor(r.media_type))
  const [found] = await api.get<any[]>(movie ? `/movie?tmdbId=${r.external_id}` : `/series?tvdbId=${r.external_id}`)
  if (!found) return nothing
  const seasons = seasonsOf(r) ?? []
  const episodes = movie ? [] : (await api.get<any[]>(`/episode?seriesId=${found.id}`)).filter((e) => seasons.includes(e.seasonNumber))
  const ours = new Set<number>(movie ? [found.id] : episodes.map((e) => e.id))

  // unmonitored first, so the app cannot grab anything new meanwhile
  if (movie) await api.put(`/movie/${found.id}`, { ...found, monitored: false })
  else {
    await api.put(`/series/${found.id}`, { ...found, seasons: found.seasons.map((s: any) => (seasons.includes(s.seasonNumber) ? { ...s, monitored: false } : s)) })
    if (ours.size) await api.put('/episode/monitor', { episodeIds: [...ours], monitored: false })
  }
  const dropped = await dropDownloads(r.media_type, ours)

  if (movie) await api.del(`/movie/${found.id}?deleteFiles=true`).catch(gone)
  else {
    const files = await api.get<any[]>(`/episodefile?seriesId=${found.id}`)
    const others = files.some((f) => !seasons.includes(f.seasonNumber)) || found.seasons.some((s: any) => s.monitored && !seasons.includes(s.seasonNumber))
    if (!others) await api.del(`/series/${found.id}?deleteFiles=true`).catch(gone)
    else for (const f of files) if (seasons.includes(f.seasonNumber)) await api.del(`/episodefile/${f.id}`).catch(gone)
  }
  return dropped
}

// --- For the Doctarr

function notABook(requestId: number) {
  const r = requestRow(requestId)
  if (r && isBook(r.media_type)) throw new Error(BOOKS_PICKED)
  if (r?.media_type === 'podcast') throw new Error(NO_RELEASES)
  if (r?.media_type === 'manga') throw new Error(MANGA_PICKED)
  if (r?.media_type === 'comic') throw new Error(COMICS_PICKED)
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
