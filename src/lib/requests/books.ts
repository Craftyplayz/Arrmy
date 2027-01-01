// The loop's part for books. LazyLibrarian picks, grabs, files and replaces the releases; Arrmy tells it which books,
// asks it to search, follows what became of it, and watches for the book to show in Audiobookshelf or Kavita.
// Nothing here deletes or moves a file or touches a torrent, and a book the library already has is never handed over:
// LazyLibrarian overwrites a book of the same author and title. A book with a named narrator is not LazyLibrarian's: editions.ts.
import { mkdir, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { audiobooks, scanAudiobooks } from '../apps/audiobookshelf.ts'
import { HttpError, redact } from '../apps/http.ts'
import { kavita } from '../apps/kavita.ts'
import { type BookType, lazylibrarian } from '../apps/lazylibrarian.ts'
import { kavitaHas } from '../books/kavita.ts'
import { fadedPageEpub, pickFadedPage, searchFadedPage } from '../books/fadedpage.ts'
import { findGutenberg, gutenbergEpub } from '../books/gutenberg.ts'
import { workKey } from '../books/openlibrary.ts'
import { db } from '../db.ts'
import { env } from '../env.ts'
import { acceptedBooks, endManual, fileBook, manualStep, refusal, unmatchedAt } from '../manual/import.ts'
import { safeName } from '../manual/rules.ts'
import { clearUpload } from '../manual/uploads.ts'
import { openProblem, resolveProblemsOf } from '../problems.ts'
import { isOut, type Named, namedIn, notMatched, sameBook } from './bookrules.ts'
import { isEditionOf } from './editionrules.ts'
import { searchEdition } from './editions.ts'
import {
  backoff, backoffRanOut, type BookMedia, ERROR_BACKOFF, GONE_AFTER, importStep, MAX_FAILED_SEARCHES, MAX_PLEX_TRIES, PLEX_WAIT, type RequestFacts,
  SEARCH_BACKOFF,
} from './rules.ts'
import {
  attempt, type BookRow, booksOf, checkSoon, closeStep, counts, type Download, download, downloadsOf, endDownloadStep, finished, isLive, isLocked, itemsOf, lock,
  logMoment, openStep, openStepOf, patchStep, type RequestDbRow, requestRow, shared, updateBook, updateDownload, updateRequest,
} from './store.ts'

export type BookRequest = RequestDbRow & { media_type: BookMedia }

export const PLACE: Record<BookMedia, string> = { audiobook: 'Audiobookshelf', ebook: 'Kavita' }
const TYPE: Record<BookMedia, BookType> = { audiobook: 'AudioBook', ebook: 'eBook' }
/** LazyLibrarian gives up on a download after two hours without progress. After this long, it did not. */
const LEFT_ALONE = 3 * 3_600_000

export const bookRow = (id: number) => db().prepare('SELECT * FROM request_books WHERE id = ?').get(id) as BookRow | undefined
export const downloadsFor = (b: BookRow) => downloadsOf(b.request_id).filter((d) => itemsOf(d).includes(b.id))
/** Which book a line is about, when its Request has several. */
export const of = (r: RequestDbRow, b: BookRow) => (r.scope === 'title' ? '' : `: ${b.title}`)
export const bookOf = (d: Download) => {
  const r = requestRow(d.request_id), b = bookRow(itemsOf(d)[0]!)
  return r && b ? of(r, b) : ''
}

// --- What the apps say

/** Whether Audiobookshelf or Kavita has a book; with a named narrator, that very Edition. filed: LazyLibrarian just filed it, so the folder's name counts too. */
export async function shelf(type: BookMedia): Promise<(book: Named & { narrator?: string | null }, filed?: boolean) => Promise<boolean>> {
  if (type === 'ebook') return kavitaHas
  const all = await audiobooks()
  return async (book, filed) => !!audiobookOf(all, book, filed)
}

/** The item of Audiobookshelf's that is this book, or this Edition. */
export const audiobookOf = (all: Awaited<ReturnType<typeof audiobooks>>, book: Named & { narrator?: string | null }, filed?: boolean) =>
  book.narrator ? all.find((a) => isEditionOf(a, book, book.narrator!))
    : all.find((a) => sameBook(a, book)) ?? (filed ? all.find((a) => sameBook({ title: a.folder.split('/').at(-1)!, author: a.folder }, book)) : undefined)

type LLBook = Named & { id: string; status: string }
const readBooks = async (type: BookMedia): Promise<LLBook[]> =>
  (await lazylibrarian.getAllBooks()).map((b) => ({
    id: String(b.BookID), title: String(b.BookName ?? ''), author: b.AuthorName ? String(b.AuthorName) : null, status: String(b[type === 'ebook' ? 'Status' : 'AudioStatus'] ?? ''),
  }))

/** It may keep a work under another edition's id. One it has the file of goes first. */
function entryOf(books: LLBook[], b: BookRow): LLBook | undefined {
  const key = workKey(b.work_id), same = books.filter((x) => x.id === key || sameBook(x, b))
  return same.find(has) ?? same.find((x) => x.id === key) ?? same[0]
}
const has = (entry: LLBook) => ['Open', 'Have'].includes(entry.status)

/** A line of its history. Its NZBurl is left out: it can hold an indexer's key. */
type Grab = { key: string; bookId: string; status: string; title: string; indexer: string; size: number; hash: string | null; reason: string; at: number }
const readGrabs = async (type: BookMedia): Promise<Grab[]> =>
  (await lazylibrarian.getHistory()).filter((h) => h.AuxInfo === TYPE[type]).map((h) => {
    const title = String(h.NZBtitle ?? ''), indexer = String(h.NZBprov ?? '')
    const hash = /^(torrent|magnet|torznab)$/i.test(String(h.NZBmode)) && h.DownloadID ? String(h.DownloadID).toUpperCase() : null
    return {
      key: hash ?? `${indexer}|${title}`, bookId: String(h.BookID), status: String(h.Status), title, indexer, hash, at: Date.parse(String(h.NZBdate)) || 0,
      size: Math.round((Number(h.NZBsize) || 0) * 1e6), reason: redact(String(h.DLResult || 'LazyLibrarian reports that it failed')).slice(0, 300),
    }
  })
const RUNNING = ['Snatched', 'Seeding', 'Processed']
const FAILED = ['Failed', 'Aborted']

// --- Problems: one per kind and Request, open as long as one of its books has it

export function problem(r: BookRequest, b: BookRow, kind: string, summary: string, detail: unknown) {
  if (r.available_at !== null) return
  if (bookRow(b.id)?.problem !== kind) solved(b.id, 'It has another Problem now')
  updateBook(b.id, { problem: kind })
  openProblem(kind, summary, { book: b.title, author: b.author, ...(detail as object) }, r.id)
}

export function solved(bookId: number, how: string, kind?: string) {
  const b = bookRow(bookId)
  if (!b?.problem || (kind && b.problem !== kind)) return
  updateBook(bookId, { problem: null })
  if (!booksOf(b.request_id).some((other) => other.problem === b.problem)) resolveProblemsOf(b.request_id, how, { kind: b.problem })
}

/** The magnet the Admin added for a book does not move. */
export function bookMagnetStuck(d: Download, summary: string, detail: object) {
  const r = requestRow(d.request_id) as BookRequest | undefined, b = bookRow(itemsOf(d)[0]!)
  if (r && b) problem(r, b, 'download-stuck', summary, detail)
}

/** A book's download brought something new. */
export const bookMoves = (d: Download) => { for (const id of itemsOf(d)) if (bookRow(id)?.problem !== 'import-failed') solved(id, 'A new download is moving') }

// --- Available

function bookAvailable(r: BookRequest, b: BookRow) {
  updateBook(b.id, { available_at: Date.now(), phase: 'imported', next_search_at: null })
  solved(b.id, 'It became Available')
}

/** The Request is Available once every book that is out is. */
export function settle(id: number) {
  const r = requestRow(id), now = Date.now()
  const out = booksOf(id).filter((b) => b.available_at !== null || isOut(b.releases_on, now))
  if (!r || r.available_at !== null || !out.length || out.some((b) => b.available_at === null)) return
  updateRequest(id, { available_at: now })
  logMoment(id, 'available', r.media_type === 'ebook' ? 'Ready to read' : 'Ready to listen', { totalMs: now - r.asked_at }, r.asked_at)
  resolveProblemsOf(id, 'It became Available')
}

/** Marks the books the library already has, right after they were asked for. */
export const markOwned = (id: number) => lock(id, async () => {
  const r = requestRow(id) as BookRequest | undefined
  if (!r || r.removing) return
  const owned = await shelf(r.media_type), found: BookRow[] = []
  for (const b of booksOf(id)) if (b.available_at === null && !b.added && await owned(b)) found.push(b)
  for (const b of found) bookAvailable(r, b)
  if (found.length) logMoment(id, 'import', `Already in the library${r.scope === 'title' ? '' : `: ${found.map((b) => b.title).join(', ')}`}`)
  settle(id)
})

// --- Reconcile

export async function reconcileBooks(): Promise<void> {
  const rows = db().prepare(`SELECT id, media_type FROM requests r WHERE removing = 0
    AND EXISTS (SELECT 1 FROM request_books WHERE request_id = r.id AND narrator IS NULL AND added = 1 AND available_at IS NULL)`).all() as { id: number; media_type: BookMedia }[]
  for (const type of ['audiobook', 'ebook'] as const) {
    const mine = rows.filter((r) => r.media_type === type)
    if (!mine.length) continue
    const books = await readBooks(type), grabs = await readGrabs(type)
    let read: ReturnType<typeof shelf> | undefined
    for (const { id } of mine) {
      if (isLocked(id)) continue
      await attempt(`request ${id}`, () => lock(id, async () => {
        const r = requestRow(id) as BookRequest | undefined
        if (!r || r.removing) return
        for (const { id: bookId, narrator, added, available_at } of booksOf(id)) {
          if (narrator || !added || available_at !== null) continue
          await follow(r, bookRow(bookId)!, books, grabs)
          const b = bookRow(bookId)!
          if (b.phase === 'imported') await show(r, b, await (read ??= shelf(type)))
        }
        settle(id)
      }))
    }
  }
}

/** The same torrent failed for this book before, so it will again. Not when it only was not matched, before Arrmy could import such a one itself. */
const spent = (b: BookRow, g: Grab) => !!g.hash && downloadsFor(b).some((d) => d.hash === g.hash && d.state === 'dead' && (d.path !== null || !notMatched(d.reason ?? '')))

/** Takes on what LazyLibrarian grabbed, in a search of Arrmy's or by itself. */
function adopt(r: BookRequest, b: BookRow, grabs: Grab[]) {
  for (const g of grabs) {
    if (!['Snatched', 'Seeding'].includes(g.status) || downloadsFor(b).some((d) => d.guid === g.key && (isLive(d) || d.state === 'imported')) || spent(b, g)) continue
    const { lastInsertRowid } = db().prepare(`INSERT INTO downloads (request_id, state, hash, protocol, guid, title, indexer, size, items, grabbed_at)
      VALUES (?, 'active', ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(r.id, g.hash, g.hash ? 'torrent' : 'direct', g.key, g.title, g.indexer, g.size, JSON.stringify([b.id]), Date.now())
    logMoment(r.id, 'grab', `Release picked${of(r, b)}`, { release: g.title, indexer: g.indexer, size: g.size, by: 'LazyLibrarian' })
    openStep(r.id, 'download', `Downloading${of(r, b)}`, { release: g.title }, Number(lastInsertRowid))
  }
}

/**
 * What LazyLibrarian filed last for a book, when its name says it is another book of the Request: its history names the file.
 * Over once that file is replaced or gone, which its size tells.
 * shortcut: only a filed file is followed, so an audiobook's folder is not; compare its tags when one is filed wrongly.
 */
async function wrongBook(r: BookRequest, b: BookRow, grabs: Grab[]): Promise<{ grab: Grab; other: BookRow; size: number } | undefined> {
  const grab = grabs.filter((g) => ['Processed', 'Seeding'].includes(g.status)).sort((x, y) => y.at - x.at)[0]
  const other = grab && namedIn(grab.title, booksOf(r.id))
  if (!other || other.id === b.id) return
  const file = await stat(/*turbopackIgnore: true*/ grab.reason).catch(() => null), size = file?.isFile() ? file.size : null
  const seen = db().prepare("SELECT json_extract(detail, '$.size') AS size FROM problems WHERE kind = 'wrong-book' AND request_id = ? AND json_extract(detail, '$.release') = ? ORDER BY id LIMIT 1")
    .get(r.id, grab.title) as { size: number } | undefined
  return size !== null && (!seen || seen.size === size) ? { grab, other, size } : undefined
}

async function follow(r: BookRequest, b: BookRow, books: LLBook[], grabs: Grab[]): Promise<void> {
  const now = Date.now(), entry = entryOf(books, b), mine = grabs.filter((g) => g.bookId === entry?.id)
  adopt(r, b, mine)
  const live = downloadsFor(b).filter(isLive)
  const wrong = entry && has(entry) && await wrongBook(r, b, mine)
  if (wrong) {
    const reason = `LazyLibrarian filed it as ${b.title}, but it is ${wrong.other.title}`
    for (const d of live.filter((x) => x.guid === wrong.grab.key)) {
      updateDownload(d.id, { state: 'dead', reason, ended_at: now })
      endDownloadStep(d, now)
      closeStep(r.id, 'import', {}, d.id)
      logMoment(r.id, 'swap', `The wrong book was filed${of(r, b)}`, { release: d.title, indexer: d.indexer, reason })
    }
    // covered: not searched, and not Available by the file's name, while the wrong file is there
    updateBook(b.id, { phase: 'covered' })
    return problem(r, b, 'wrong-book', `${wrong.other.title} was filed as ${b.title}`, {
      release: wrong.grab.title, indexer: wrong.grab.indexer, file: wrong.grab.reason, size: wrong.size, fix: 'Rename the file after the book it is, or replace it with the right one.',
    })
  }
  if (entry && has(entry)) {
    for (const d of live) {
      if (d.manual) {
        // never handed over: LazyLibrarian got the book another way, and importing would overwrite that
        await endManual(d, d.import_tries ? 'imported' : { refused: OWNED })
        continue
      }
      if (d.finished_at === null) finished(d.id, now, of(r, b))
      if (isFree(d) && d.path) await clearUpload(d.path, d.title)
      else if (d.path && d.import_tries) logMoment(r.id, 'import', `Arrmy filed it itself${of(r, b)}`, { release: d.title, note: 'LazyLibrarian could not match the download.' })
      updateDownload(d.id, { state: 'imported', progress: 1, ended_at: now })
      closeStep(r.id, 'import', {}, d.id)
    }
    if (b.phase !== 'imported') updateBook(b.id, { phase: 'imported', next_search_at: null, shown_tries: 0, shown_tried_at: null })
    if (b.problem !== 'not-shown') solved(b.id, 'It was filed')
    return
  }
  for (let d of live) {
    const g = mine.find((x) => x.key === d.guid && !FAILED.includes(x.status)) ?? mine.find((x) => x.key === d.guid)
    if (!d.manual && d.path === null && d.hash && g && FAILED.includes(g.status) && notMatched(g.reason)) {
      const path = await unmatchedAt(d, r.media_type, b.title)
      if (path && d.finished_at === null) finished(d.id, now, of(r, b))
      updateDownload(d.id, { path, ...(path && { import_tries: 0, import_tried_at: null, reason: null }) })
      d = download(d.id)
    }
    if (d.manual || d.path) {
      const outcome = await manualStep(d, 'LazyLibrarian', async (due) => {
        if (!entry) return { refused: 'LazyLibrarian no longer knows the book' }
        // looked up again: it may have come into the library since the Admin gave this
        return await (await shelf(r.media_type))(b) ? { refused: OWNED } : fileBook(r.media_type, entry.id)(due)
      })
      if (outcome === 'gone') died(r, b, d, 'It was removed from qBittorrent')
      else if (typeof outcome === 'object' && !d.manual) died(r, b, d, `${g?.reason ?? 'LazyLibrarian could not match it'}. Arrmy tried to import it: ${outcome.refused}`)
      else if (typeof outcome === 'object') {
        await endManual(d, outcome)
        const { summary, detail } = refusal(b.title, 'LazyLibrarian', d, outcome.refused)
        problem(r, b, 'import-failed', summary, detail)
      }
      continue
    }
    if (g && RUNNING.includes(g.status)) await filing(r, b, d)
    else if (g || now - d.grabbed_at > GONE_AFTER) died(r, b, d, g?.reason ?? 'LazyLibrarian no longer knows this download')
  }
  const covered = downloadsFor(b).some(isLive)
  // imported, but its file is gone from LazyLibrarian: searched again
  if (!covered && b.phase === 'imported') updateBook(b.id, { next_search_at: 0 })
  updateBook(b.id, { phase: covered ? 'covered' : 'missing' })
}

export function died(r: BookRequest, b: BookRow, d: Download, reason: string) {
  const now = Date.now()
  updateDownload(d.id, { state: 'dead', reason, ended_at: now })
  endDownloadStep(d, now)
  closeStep(r.id, 'import', {}, d.id)
  logMoment(r.id, 'swap', `The download failed, trying another${of(r, b)}`, { release: d.title, indexer: d.indexer, reason, ...(!d.manual && { note: 'Arrmy will not wait for this torrent again.' }) })
  updateBook(b.id, { next_search_at: 0 })
}

/** A download LazyLibrarian still counts on: moving, or finished and to be filed by it. */
async function filing(r: BookRequest, b: BookRow, d: Download): Promise<void> {
  const now = Date.now(), step = importStep(d, false, now)
  if (d.finished_at === null && d.idle_ms >= LEFT_ALONE) {
    problem(r, b, 'download-stuck', `The download of ${b.title} stopped and LazyLibrarian did not replace it`, { release: d.title, hash: d.hash, progress: d.progress })
  }
  if (step === 'wait') return
  updateDownload(d.id, { import_tried_at: now })
  if (step === 'give up') {
    return problem(r, b, 'import-failed', `${b.title} was downloaded but LazyLibrarian does not file it`, { release: d.title, hash: d.hash, tries: d.import_tries })
  }
  await lazylibrarian.forceProcess()
  updateDownload(d.id, { import_tries: d.import_tries + 1 })
  const log = openStepOf(r.id, 'import', d.id)
  if (log) patchStep(log, { tries: d.import_tries + 1 })
}

/** Filed: asks for a scan and waits for the book to show. */
export async function show(r: BookRequest, b: BookRow, shown: Awaited<ReturnType<typeof shelf>>): Promise<void> {
  const place = PLACE[r.media_type], now = Date.now(), due = now - (b.shown_tried_at ?? 0) >= PLEX_WAIT
  const from = downloadsFor(b).findLast((d) => d.state === 'imported')?.id
  const step = openStepOf(r.id, 'library', from) ?? openStep(r.id, 'library', `Waiting for it to show in ${place}${of(r, b)}`, {}, from)
  if (await shown(b, true)) {
    patchStep(step, {}, now)
    return bookAvailable(r, b)
  }
  if (!due) return
  if (b.shown_tries >= MAX_PLEX_TRIES) problem(r, b, 'not-shown', `${b.title} is in the library but ${place} does not show it`, { scans: b.shown_tries })
  if (r.media_type === 'audiobook') await scanAudiobooks()
  else for (const library of await kavita.libraries()) if (library.name === 'Books' || library.folders.includes('/data/media/books')) await kavita.scan(library.id)
  updateBook(b.id, { shown_tries: b.shown_tries + 1, shown_tried_at: now })
  patchStep(step, { scans: b.shown_tries + 1 })
}

// --- Searches: LazyLibrarian does one at a time, and each takes minutes

/** Searches the books that are due, single books before those of a series or author. */
export async function bookSearches(): Promise<void> {
  const state = shared()
  if (state.searchingBooks) return
  state.searchingBooks = true
  const next = db().prepare(`SELECT b.id FROM request_books b JOIN requests r ON r.id = b.request_id
    WHERE r.removing = 0 AND b.available_at IS NULL AND b.phase = 'missing' AND b.next_search_at <= ? AND (b.releases_on IS NULL OR b.releases_on <= date('now'))
    ORDER BY r.scope <> 'title', b.next_search_at, b.id LIMIT 1`)
  try {
    for (let row, down = false; !down && (row = next.get(Date.now()));) {
      const id = row.id as number
      updateBook(id, { next_search_at: Date.now() + ERROR_BACKOFF[0]! }) // unless the search says otherwise
      await attempt('book search', () => searchBook(id).catch((error) => { down = true; throw error }))
    }
  } finally {
    state.searchingBooks = false
  }
}

export function searchFailed(id: number, error: unknown) {
  const b = bookRow(id), r = b && (requestRow(b.request_id) as BookRequest | undefined)
  if (!r) return
  const failed = b.failed_searches + 1
  updateBook(id, { failed_searches: failed, searched_at: Date.now(), next_search_at: Date.now() + backoff(ERROR_BACKOFF, failed)! })
  if (failed >= MAX_FAILED_SEARCHES) problem(r, b, 'search-failing', `Searching for ${b.title} keeps failing`, { tries: failed, error: (error as Error).message })
}

async function searchBook(id: number): Promise<void> {
  const { request_id: requestId, narrator } = bookRow(id)!
  if (narrator) return searchEdition(id)
  let entry: string | undefined, before = new Set<string>()
  try {
    entry = await lock(requestId, async () => {
      const r = requestRow(requestId) as BookRequest | undefined, b = bookRow(id)
      if (!r || !b || r.removing) return
      const taken = await handOver(r, b)
      if (taken) before = taken.before
      return taken?.id
    })
  } catch (error) {
    if (!counts(error)) throw error
    return searchFailed(id, error)
  }
  if (!entry) return

  const r = requestRow(requestId) as BookRequest | undefined, b = bookRow(id)
  if (!r || !b) return
  const step = openStep(requestId, 'search', `Searching for a release${of(r, b)}`)
  let grabs: Grab[]
  try {
    await lazylibrarian.searchBook(entry, TYPE[r.media_type])
    grabs = (await readGrabs(r.media_type)).filter((g) => g.bookId === entry)
  } catch (error) {
    // it answered a moment ago, so a search that breaks off or times out is a failed search
    patchStep(step, { failed: (error as Error).message }, Date.now())
    return searchFailed(id, error)
  }
  await lock(requestId, async () => {
    if (!bookRow(id)) return
    const now = Date.now(), fresh = grabs.filter((g) => !before.has(g.key))
    patchStep(step, {
      found: fresh.length, note: 'LazyLibrarian only tells which releases it took, not which it turned down.',
      releases: fresh.map((g) => ({ name: g.title, indexer: g.indexer, size: g.size, quality: '', languages: [], seeders: null, turnedDown: FAILED.includes(g.status) ? [g.reason] : [] })),
    }, now)
    adopt(r, b, grabs)
    for (const g of fresh.filter((x) => FAILED.includes(x.status))) {
      db().prepare(`INSERT INTO downloads (request_id, state, hash, protocol, guid, title, indexer, size, items, grabbed_at, reason, ended_at)
        VALUES (?, 'refused', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(r.id, g.hash, g.hash ? 'torrent' : 'direct', g.key, g.title, g.indexer, g.size, JSON.stringify([id]), now, g.reason, now)
    }
    solved(id, 'The search works again', 'search-failing')
    checkSoon()
    if (downloadsFor(b).some(isLive) || (r.media_type === 'ebook' && await fromFreeSource(r, b, step))) {
      return updateBook(id, { phase: 'covered', searched_at: now, empty_searches: 0, failed_searches: 0 })
    }
    cameUpEmpty(r, b, now, 'that LazyLibrarian accepts')
  })
}

/** Sites of free ebooks, asked in turn for an ebook LazyLibrarian found nothing for. key names its downloads and folders. */
const FREE = [
  { name: 'FadedPage', key: 'fadedpage', find: async (b: BookRow) => { const f = pickFadedPage(await searchFadedPage(b.title), b); return f && { id: f.pid, title: f.title } }, epub: fadedPageEpub },
  { name: 'Project Gutenberg', key: 'gutenberg', find: findGutenberg, epub: gutenbergEpub },
]
const isFree = (d: Download) => FREE.some((s) => s.name === d.indexer)

/** An epub of a free site's, saved where uploads go and followed as a finished download that LazyLibrarian files. Call it inside lock(). */
async function fromFreeSource(r: BookRequest, b: BookRow, step: number): Promise<boolean> {
  for (const source of FREE) {
    try {
      const found = await source.find(b)
      if (!found) continue
      if (!(await acceptedBooks('ebook')).includes('epub')) return false
      const guid = `${source.key}:${found.id}`
      if (downloadsFor(b).some((d) => d.guid === guid && d.state === 'dead')) continue
      const epub = await source.epub(found.id), name = safeName(`${b.title}.epub`, 'ebook'), dir = join(env.UPLOADS_DIR, String(r.id), `${source.key}-${found.id}`)
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, name), epub)
      const { lastInsertRowid } = db().prepare(`INSERT INTO downloads (request_id, state, protocol, guid, title, indexer, size, items, grabbed_at, path, progress, has_metadata)
        VALUES (?, 'active', 'direct', ?, ?, ?, ?, ?, ?, ?, 1, 1)`)
        .run(r.id, guid, name, source.name, epub.length, JSON.stringify([b.id]), Date.now(), dir)
      logMoment(r.id, 'grab', `Release picked${of(r, b)}`, { release: found.title, indexer: source.name, size: epub.length, by: 'Arrmy', note: `LazyLibrarian found nothing, ${source.name} has it.` })
      finished(Number(lastInsertRowid), Date.now(), of(r, b))
      return true
    } catch (error) {
      // only a fallback: a site that is down is a site that has nothing
      patchStep(step, { [source.key]: (error as Error).message })
    }
  }
  return false
}

/** A search that found nothing (more). which: the releases that count. */
export function cameUpEmpty(r: BookRequest, b: BookRow, now: number, which: string) {
  const empties = b.empty_searches + 1
  updateBook(b.id, { searched_at: now, failed_searches: 0, empty_searches: empties, next_search_at: now + backoff(SEARCH_BACKOFF, empties)! })
  const tried = downloadsFor(b).filter((d) => !d.manual && ['dead', 'refused'].includes(d.state))
  if (tried.length) {
    problem(r, b, 'out-of-releases', `Every release of ${b.title} ${which} was tried and none worked`,
      { tried: tried.map((d) => ({ release: d.title, indexer: d.indexer, why: d.reason })) })
  } else if (backoffRanOut(empties)) problem(r, b, 'nothing-found', `No search has found an acceptable release of ${b.title}${b.narrator ? ` ${which}` : ''}`, { searches: empties })
}

const OWNED = 'The library already has this book, and importing would overwrite it'

/** LazyLibrarian's entry of a book, added when it has none. */
async function entryFor(type: BookMedia, b: BookRow): Promise<LLBook> {
  const known = entryOf(await readBooks(type), b)
  if (known) return known
  await lazylibrarian.addBook(workKey(b.work_id))
  const added = entryOf(await readBooks(type), b)
  if (!added) throw new HttpError('LazyLibrarian did not add the book', 200)
  return added
}

/** Before a file of the Admin: LazyLibrarian knows the book, unless it is an Edition, and nobody has it yet. Call it inside lock(). */
export async function takeBook(r: RequestDbRow, b: BookRow): Promise<void> {
  const type = r.media_type as BookMedia
  if (b.available_at !== null || await (await shelf(type))(b) || (!b.narrator && has(await entryFor(type, b)))) throw new Error(`${OWNED}.`)
  updateBook(b.id, { added: 1 })
}

export function inLibrary(r: BookRequest, b: BookRow) {
  bookAvailable(r, b)
  logMoment(r.id, 'import', `Already in the library${of(r, b)}`)
  settle(r.id)
}

/** Makes sure LazyLibrarian wants the book. Nothing when there is nothing to search: the library has it, or it is on its way. */
async function handOver(r: BookRequest, b: BookRow): Promise<{ id: string; before: Set<string> } | void> {
  if (await (await shelf(r.media_type))(b)) return inLibrary(r, b)
  const entry = await entryFor(r.media_type, b)
  if (has(entry)) {
    // filed, but not shown yet. An ebook Arrmy never asked for counts as it is.
    if (r.media_type === 'ebook' && !b.added) return inLibrary(r, b)
    updateBook(b.id, { added: 1, phase: 'imported', next_search_at: null })
    return checkSoon()
  }
  if (!['Wanted', 'Snatched'].includes(entry.status)) await lazylibrarian.queueBook(entry.id, TYPE[r.media_type])
  updateBook(b.id, { added: 1 })
  const { id } = entry, grabs = (await readGrabs(r.media_type)).filter((g) => g.bookId === id)
  adopt(r, b, grabs)
  if (downloadsFor(b).some(isLive)) return updateBook(b.id, { phase: 'covered' })
  return { id, before: new Set(grabs.map((g) => g.key)) }
}

// --- For the pages and the Admin

/** What the Request waits for, as stuckReason takes it: the book that is furthest from being there. */
export function bookFacts(r: RequestDbRow, books = booksOf(r.id)): RequestFacts {
  const now = Date.now(), order = ['missing', 'covered', 'imported', 'unreleased']
  const waiting = books.filter((b) => b.available_at === null)
    .map((b) => ({ ...b, phase: isOut(b.releases_on, now) ? b.phase : 'unreleased' }))
    .sort((a, b) => order.indexOf(a.phase) - order.indexOf(b.phase) || (a.next_search_at ?? 0) - (b.next_search_at ?? 0))
  return waiting[0] && r.available_at === null ? waiting[0] : r
}

export type BookState = { title: string; author: string | null; narrator: string | null; year: number | null; position: number | null; state: string }

/** Each book of a Request and where it stands. Safe for a Requester. */
export function bookStates(requestId: number): BookState[] {
  const r = requestRow(requestId), now = Date.now(), actives = downloadsOf(requestId).filter((d) => d.state === 'active')
  return booksOf(requestId).map((b) => {
    const active = actives.find((d) => itemsOf(d).includes(b.id))
    const state = b.available_at !== null ? 'Available'
      : !isOut(b.releases_on, now) ? `Not released yet, expected ${b.releases_on!.slice(0, 10)}`
      : b.phase === 'imported' ? `Waiting for ${PLACE[r!.media_type as BookMedia]}`
      : active ? `Downloading ${Math.floor(active.progress * 100)}%`
      : b.empty_searches || b.failed_searches ? 'Not found yet, searched again later' : 'Waiting to be searched'
    return { title: b.title, author: b.author, narrator: b.narrator, year: b.year, position: b.position, state }
  })
}

/** Searches what is still missing again, from the start of the waits. */
export const searchBooksNow = (requestId: number) => {
  db().prepare("UPDATE request_books SET next_search_at = 0, empty_searches = 0, failed_searches = 0 WHERE request_id = ? AND available_at IS NULL AND phase = 'missing'").run(requestId)
}

/** LazyLibrarian stops looking for the Request's books, unless another Request wants them. Files, downloads and torrents stay. */
export async function forgetBooks(r: RequestDbRow): Promise<void> {
  const type = r.media_type as BookMedia
  const elsewhere = db().prepare('SELECT 1 FROM request_books b JOIN requests r ON r.id = b.request_id WHERE b.work_id = ? AND b.narrator IS NULL AND r.media_type = ? AND r.id <> ? AND r.removing = 0')
  const mine = booksOf(r.id).filter((b) => b.added && !b.narrator && !elsewhere.get(b.work_id, type, r.id))
  if (!mine.length) return
  const books = await readBooks(type)
  for (const b of mine) {
    const entry = entryOf(books, b)
    if (entry && !has(entry) && entry.status !== 'Skipped') await lazylibrarian.unqueueBook(entry.id, TYPE[type])
  }
}
