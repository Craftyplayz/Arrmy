// The finished files of an account's Requests, for its device. Read only. A path is never made from what a device sent.
import { createHash, randomBytes } from 'node:crypto'
import { constants, type Stats } from 'node:fs'
import { type FileHandle, open, readdir, realpath, stat } from 'node:fs/promises'
import { basename, extname, join, relative, sep } from 'node:path'
import type { Account } from '../accounts.ts'
import { kapowarr } from '../apps/kapowarr.ts'
import { mangarr } from '../apps/mangarr.ts'
import { audit } from '../audit.ts'
import { db } from '../db.ts'
import { plain, sameBook, surname, words } from '../requests/bookrules.ts'
import { COMIC_ROOT } from '../requests/comics.ts'
import { MANGA_ROOT } from '../requests/manga.ts'
import { attempt } from '../requests/store.ts'
import { forgetWaiting, sends, waitingCache } from './index.ts'
import { FILES_PER_ANSWER, safeSegment } from './rules.ts'

/** path: below the kind's root, with forward slashes. folder ('' for none) and name: what the device saves it as, before they are made safe. */
type Found = { path: string; folder: string; name: string; requestId: number }
/** missing: how many the account should have that have no file of this kind. */
type Kind = { root: string; extension: string; find: (account: Account) => Promise<{ found: Found[]; missing?: number }> }

const MINE = 'r.requested_by = ? COLLATE NOCASE AND r.removing = 0'

// made once: localeCompare with options makes a new one for every comparison
const { compare } = new Intl.Collator('en', { numeric: true })

/** The files below a folder. Links are left out. */
async function filesIn(root: string, folder: string, extension: string): Promise<string[]> {
  const entries = await readdir(join(/*turbopackIgnore: true*/ root, folder), { recursive: true, withFileTypes: true })
  return entries.filter((e) => e.isFile() && extname(e.name).toLowerCase() === extension)
    .map((e) => relative(root, join(e.parentPath, e.name)).split(sep).join('/'))
    .sort(compare)
}

/**
 * A Kindle's own order: <Series>/<Series> - 01 - <Title>, and "- - <Title>" by itself for a book of no series. Only a series
 * Request knows its books' series.
 */
export function ebookPlace(book: { title: string; scope: string; request: string; position: number | null }): { folder: string; name: string } {
  if (book.scope !== 'series') return { folder: '', name: `- - ${book.title}` }
  const series = book.request.replace(/ \(series\)$/, ''), [whole, part] = String(book.position ?? '').split('.')
  const number = whole ? `${whole.padStart(2, '0')}${part ? `.${part}` : ''} - ` : ''
  return { folder: series, name: `${series} - ${number}${book.title}` }
}

/** LazyLibrarian names an ebook <Author>/<Title>.epub. Each book counts by itself: its Request waits again whenever someone adds a book. */
async function findEbooks(account: Account) {
  const books = db().prepare(`SELECT b.title, b.author, b.request_id, b.position, r.scope, r.title AS request FROM request_books b JOIN requests r ON r.id = b.request_id
    WHERE r.media_type = 'ebook' AND b.available_at IS NOT NULL AND ${MINE} ORDER BY r.id, b.position, b.id`)
    .all(account.username) as { title: string; author: string | null; request_id: number; position: number | null; scope: string; request: string }[]
  if (!books.length) return { found: [], missing: 0 }
  const files = (await filesIn(KINDS.ebook!.root, '', '.epub')).map((path) => {
    const title = basename(path, extname(path))
    return { path, title, author: path, plain: plain(title) }
  })
  // sameBook wants the author's surname among the path's words, so only those files are compared
  const byWord = new Map<string, typeof files>()
  for (const file of files) for (const word of new Set(words(file.path).split(' '))) byWord.get(word)?.push(file) ?? byWord.set(word, [file])
  const found = books.flatMap((book): Found[] => {
    const name = surname(book.author), near = name ? byWord.get(name) ?? [] : files, title = plain(book.title)
    const file = near.find((f) => f.plain === title && sameBook(f, book)) ?? near.find((f) => sameBook(f, book))
    return file ? [{ path: file.path, ...ebookPlace(book), requestId: book.request_id }] : []
  })
  return { found, missing: books.length - found.length }
}

/**
 * The .cbz of the account's Available manga or comics. folders asks the app and gives, per Request's external id, the folder
 * below the kind's root; named: what the device calls it.
 */
async function findSeries(account: Account, kind: 'manga' | 'comic', folders: () => Promise<(id: number) => unknown>, named: (folder: string) => string) {
  const requests = db().prepare(`SELECT r.id, r.external_id FROM requests r WHERE r.media_type = ? AND r.available_at IS NOT NULL AND ${MINE} ORDER BY r.id`)
    .all(kind, account.username) as { id: number; external_id: number }[]
  if (!requests.length) return { found: [] }
  const folderOf = await folders(), found: Found[] = []
  for (const { id, external_id } of requests) {
    const folder = folderOf(external_id)
    // it may be a folder in a folder, but never the root or a way out of it
    if (typeof folder !== 'string' || folder.split(/[/\\]/).some((part) => !part || part === '.' || part === '..')) continue
    await attempt(`device files of request ${id}`, async () => {
      for (const path of await filesIn(KINDS[kind]!.root, folder, '.cbz')) {
        found.push({ path, folder: named(folder), name: basename(path, extname(path)), requestId: id })
      }
    })
  }
  return { found }
}

const findManga = (account: Account) => findSeries(account, 'manga', async () => {
  const series = await mangarr().get<{ mangaupdates_id?: unknown; folder_name?: unknown }[]>('/series')
  return (id) => series.find((s) => s.mangaupdates_id === id)?.folder_name
}, (folder) => basename(folder))

// Kapowarr gives the whole path, and names it <Series>/Volume N (year): the last part alone says nothing
const findComics = (account: Account) => findSeries(account, 'comic', async () => {
  const volumes = await kapowarr().get<{ comicvine_id?: unknown; folder?: unknown }[]>('/volumes')
  return (id) => {
    const folder = volumes.find((v) => v.comicvine_id === id)?.folder
    return typeof folder === 'string' && folder.startsWith(`${COMIC_ROOT}/`) ? folder.slice(COMIC_ROOT.length + 1).replace(/\/$/, '') : null
  }
}, (folder) => folder.replaceAll('/', ' '))

/** What a device can get; the roots are replaced in tests. */
export const KINDS: Record<string, Kind> = {
  ebook: { root: '/data/media/books', extension: '.epub', find: findEbooks },
  manga: { root: MANGA_ROOT, extension: '.cbz', find: findManga },
  comic: { root: COMIC_ROOT, extension: '.cbz', find: findComics },
}

/** The real path of a library file, and what it was when checked; null for anything but a plain file of that kind inside its root, links followed. */
async function libraryFile(kind: string, path: string): Promise<{ real: string; info: Stats } | null> {
  const { root, extension } = KINDS[kind]!
  try {
    const real = await realpath(join(/*turbopackIgnore: true*/ root, path)), info = await stat(real)
    const inside = real.startsWith(await realpath(/*turbopackIgnore: true*/ root) + sep)
    return inside && extname(real).toLowerCase() === extension && info.isFile() && info.size > 0 ? { real, info } : null
  } catch {
    return null // moved or removed meanwhile
  }
}

export type Waiting = { id: string; kind: string; path: string; size: number }

/** What the account's device has not got yet, and how many of the account's ebooks have no EPUB (null: the library cannot be read). */
export type Look = { files: Waiting[]; skipped: number | null }

async function look(account: Account): Promise<Look> {
  const all = new Map<string, Found & { kind: string }>() // two Requests can have the same book
  let skipped: number | null = null
  // all three asked at once, so the look takes as long as the slowest and not the three together; merged in the same order as before
  const asked = Object.entries(KINDS).map(([kind, { find }]) => {
    const answer = find(account)
    answer.catch(() => {}) // reported below, in its turn
    return [kind, answer] as const
  })
  for (const [kind, answer] of asked) {
    // Mangarr or Kapowarr being down holds up no ebooks
    await attempt(`device ${kind} files`, async () => {
      const { found, missing } = await answer
      for (const file of found) if (!all.has(`${kind}/${file.path}`)) all.set(`${kind}/${file.path}`, { ...file, kind })
      skipped = missing ?? skipped
    })
  }

  // counted over delivered files too, so a chapter of volume 2 never lands on one of volume 1 that is on the device already
  const to = (f: Found & { kind: string }, mark = '') => `${f.folder && `${safeSegment(f.folder)}/`}${safeSegment(f.name, mark + KINDS[f.kind]!.extension)}`
  const times = new Map<string, number>()
  for (const f of all.values()) {
    const key = to(f).toLowerCase()
    times.set(key, (times.get(key) ?? 0) + 1)
  }
  const place = (f: Found & { kind: string }) => {
    const plainly = to(f)
    return times.get(plainly.toLowerCase()) === 1 ? plainly : to(f, `~${createHash('sha256').update(f.path).digest('hex').slice(0, 6)}`)
  }

  const got = new Set(db().prepare('SELECT kind, path FROM device_files WHERE account_id = ? AND delivered_at IS NOT NULL').all(account.id).map((f) => `${f.kind}/${f.path}`))
  const listed: (Found & { kind: string; size: number })[] = []
  for (const [key, f] of all) {
    if (listed.length >= FILES_PER_ANSWER) break
    const file = !got.has(key) && await libraryFile(f.kind, f.path)
    if (file) listed.push({ ...f, size: file.info.size })
  }

  const name = db().prepare(`INSERT INTO device_files (id, account_id, kind, path, request_id) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (account_id, kind, path) DO UPDATE SET request_id = excluded.request_id RETURNING id`)
  db().exec('BEGIN IMMEDIATE')
  try {
    const files = listed.map((f) => {
      const { id } = name.get(randomBytes(16).toString('base64url'), account.id, f.kind, f.path, f.requestId) as { id: string }
      return { id, kind: f.kind, path: place(f), size: f.size }
    })
    db().exec('COMMIT')
    return { files, skipped }
  } catch (error) {
    db().exec('ROLLBACK')
    throw error
  }
}

const KEPT = 30_000

/** One look at the library at a time per account, and its answer again for 30 seconds. */
export function lookFor(account: Account): Promise<Look> {
  const cache = waitingCache(), before = cache.get(account.id)
  if (before && before.until > Date.now()) return before.look
  const entry = { until: Infinity, look: look(account) }
  cache.set(account.id, entry)
  entry.look.then(() => { entry.until = Date.now() + KEPT }, () => { entry.until = 0 })
  return entry.look
}

export const waitingFiles = async (account: Account): Promise<Waiting[]> => (sends(account.id) ? (await lookFor(account)).files : [])

/** Opens a file the account's device was told of, while its Request is still there and the switch is on. The caller closes it. */
export async function openFile(account: Account, id: string): Promise<{ handle: FileHandle; size: number; etag: string } | null> {
  if (!sends(account.id)) return null
  // an ebook was Available by itself when it was listed, and stays so
  const row = db().prepare(`SELECT f.kind, f.path FROM device_files f JOIN requests r ON r.id = f.request_id
    WHERE f.id = ? AND f.account_id = ? AND ${MINE} AND (f.kind = 'ebook' OR r.available_at IS NOT NULL)`)
    .get(id, account.id, account.username) as { kind: string; path: string } | undefined
  const file = row && await libraryFile(row.kind, row.path)
  if (!file) return null
  // what was put there since the check: a link is not opened, a pipe holds nothing up, another file is refused. Windows has neither flag.
  const handle = await open(/*turbopackIgnore: true*/ file.real, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)).catch(() => null)
  const now = await handle?.stat().catch(() => null)
  if (handle && now?.isFile() && now.dev === file.info.dev && now.ino === file.info.ino) {
    return { handle, size: now.size, etag: `"${now.size}-${Math.round(now.mtimeMs)}"` }
  }
  await handle?.close().catch(() => {})
  return null
}

/** False when the file is not one of this account's. */
export function markDelivered(account: Account, id: string): boolean {
  const file = db().prepare('SELECT kind, path, delivered_at FROM device_files WHERE id = ? AND account_id = ?').get(id, account.id)
  if (!file) return false
  if (file.delivered_at === null) {
    db().prepare('UPDATE device_files SET delivered_at = ? WHERE id = ?').run(Date.now(), id)
    forgetWaiting(account.id)
    audit(account.username, 'Sent to device', { kind: file.kind, file: file.path })
  }
  return true
}
