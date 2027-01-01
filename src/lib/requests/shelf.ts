// The Admin fills in the cover or the chapters an audiobook of a Request lacks. The item is the one Audiobookshelf
// showed the book as (shown_as), never one found by title.
import type { Account } from '../accounts.ts'
import { audiobookItem, audiobooks, chapterLookup, coverSearch, setChapters, setCover } from '../apps/audiobookshelf.ts'
import { audit } from '../audit.ts'
import { db } from '../db.ts'
import { chaptersFor, lacks } from './shelfrules.ts'
import { logMoment } from './store.ts'

export type ShelfBook = { id: number; request_id: number; title: string; author: string | null; shown_as: string }

const OURS = `SELECT b.id, b.request_id, b.title, b.author, b.shown_as FROM request_books b JOIN requests r ON r.id = b.request_id
  WHERE r.media_type = 'audiobook' AND r.removing = 0 AND b.available_at IS NOT NULL AND b.shown_as IS NOT NULL`

/** The Available audiobooks of Requests whose item has no cover or no chapters: one read of the library. */
export async function lackingBooks(): Promise<(ShelfBook & { cover: boolean; chapters: boolean })[]> {
  const shelf = new Map((await audiobooks()).map((a) => [a.id, a]))
  const books = db().prepare(`${OURS} ORDER BY b.title`).all() as ShelfBook[]
  return [...new Map(books.map((b) => [b.shown_as, b])).values()].flatMap((b) => {
    const item = shelf.get(b.shown_as)
    return item && (item.lacks.cover || item.lacks.chapters) ? [{ ...b, ...item.lacks }] : []
  })
}

async function itemOf(bookId: number) {
  const book = db().prepare(`${OURS} AND b.id = ?`).get(bookId) as ShelfBook | undefined
  if (!book) throw new Error('That is not an Available audiobook of a Request.')
  const { media } = await audiobookItem(book.shown_as)
  return { book, media, missing: lacks({ coverPath: media.coverPath, chapters: media.chapters?.length ?? 0, duration: media.duration }) }
}
type Item = Awaited<ReturnType<typeof itemOf>>

async function coversFor({ book, media, missing }: Item): Promise<string[]> {
  if (!missing.cover) return []
  const title = media.metadata.title || book.title, author = media.metadata.authorName || book.author || ''
  // iTunes first: the image proxy fetches its pictures, so the Admin sees them; Audible's are only linked
  let found = await coverSearch(title, author, 'itunes')
  if (!found.length) found = await coverSearch(title, author, 'audible')
  return found.filter((url) => /^https?:\/\//i.test(url)).slice(0, 4)
}

// shortcut: only Audible's US store is asked; let the Admin pick a region if books of another one get no chapters
async function chaptersOf({ media, missing }: Item) {
  const asin = media.metadata.asin?.trim()
  return missing.chapters && asin ? chaptersFor(await chapterLookup(asin), media.duration!) : null
}

/** What a lookup finds for one book. Nothing is written. */
export async function lookUp(bookId: number) {
  const item = await itemOf(bookId)
  return { ...item.book, missing: item.missing, asin: item.media.metadata.asin?.trim() || null, covers: await coversFor(item), found: await chaptersOf(item) }
}

function wrote(admin: Account, book: ShelfBook, what: 'cover' | 'chapters') {
  audit(admin.username, `Set the ${what} of an audiobook`, { request: book.request_id, title: book.title })
  logMoment(book.request_id, 'admin', `The Admin set the ${what} of ${book.title}`)
}
const adminOnly = (account: Account) => { if (account?.role !== 'admin') throw new Error('Only the Admin can do that.') }

/** url: the one the Admin chose. It is written only if a fresh search still returns it. */
export async function applyCover(admin: Account, bookId: number, url: string): Promise<void> {
  adminOnly(admin)
  const item = await itemOf(bookId)
  if (!(await coversFor(item)).includes(url)) throw new Error('That cover is no longer among what is found. Look up again.')
  await setCover(item.book.shown_as, url)
  wrote(admin, item.book, 'cover')
}

export async function applyChapters(admin: Account, bookId: number): Promise<void> {
  adminOnly(admin)
  const item = await itemOf(bookId)
  const chapters = await chaptersOf(item)
  if (!chapters) throw new Error('There are no chapters to set for this book.')
  await setChapters(item.book.shown_as, chapters)
  wrote(admin, item.book, 'chapters')
}
