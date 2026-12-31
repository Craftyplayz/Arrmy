// The Admin's own two ways to fill a Request: a magnet link, or a file. Both become a download of the Request; the loop
// follows it and import.ts files it.
import { createWriteStream } from 'node:fs'
import { mkdir, open, rename, statfs } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream } from 'node:stream/web'
import type { Account } from '../accounts.ts'
import { HttpError } from '../apps/http.ts'
import { qbit } from '../apps/qbit.ts'
import { audit } from '../audit.ts'
import { db } from '../db.ts'
import { env } from '../env.ts'
import { bookOf, takeBook } from '../requests/books.ts'
import { ready } from '../requests/loop.ts'
import { readTorrents } from '../requests/media.ts'
import { CATEGORY, isBook, phaseOf } from '../requests/rules.ts'
import {
  booksOf, checkSoon, download, downloadsOf, finished, isLive, lock, logMoment, openStep, type RequestDbRow, requestRow, updateBook, updateRequest,
} from '../requests/store.ts'
import { acceptedBooks } from './import.ts'
import { cleanMagnet, extension, fits, magnetHash, ownFolder, safeName } from './rules.ts'
import { clearUpload, dirOf, forgetUpload, partOf, sizeOf, type Upload, uploadOf } from './uploads.ts'

/** What the Admin did cannot be done, in words. received: how much of the file is there, to go on from. */
export class Refused extends Error {
  status: number
  received?: number
  constructor(message: string, status = 400, received?: number) {
    super(message)
    this.status = status
    this.received = received
  }
}

function requestFor(admin: Account, id: number): RequestDbRow {
  if (admin?.role !== 'admin') throw new Refused('Only the Admin can do that.', 403)
  const r = requestRow(id)
  if (!r || r.removing) throw new Refused('That Request no longer exists.', 404)
  if (r.media_type === 'podcast') throw new Refused('Audiobookshelf downloads podcasts itself.')
  // shortcut: Lidarr's manual import maps files to tracks, a flow of its own; add it when a release has to be given by hand
  if (r.media_type === 'music') throw new Refused('Music takes no magnet or upload yet.')
  if (r.media_type === 'manga') throw new Refused('Manga takes no magnet or upload.')
  if (r.media_type === 'comic') throw new Refused('Comics take no magnet or upload.')
  return r
}

/** What it will fill: the movie, the episodes that are missing (or all), or the chosen book. Makes sure the app knows the title. */
async function itemsFor(r: RequestDbRow, bookId: number | null): Promise<number[]> {
  if (isBook(r.media_type)) {
    const books = booksOf(r.id), b = r.scope === 'title' ? books[0] : books.find((x) => x.id === bookId)
    if (!b) throw new Refused('Choose which book it is.')
    await lock(r.id, () => takeBook(r, b))
    return [b.id]
  }
  const { media } = await ready(r.id), { uncovered } = phaseOf(media.items, new Set())
  return (uncovered.length ? uncovered : media.items).map((i) => i.id)
}

type Given = { manual: 'magnet' | 'upload'; title: string; hash: string | null; size: number; path: string | null; items: number[] }

function insert(r: RequestDbRow, g: Given): number {
  const upload = g.manual === 'upload'
  const { lastInsertRowid } = db().prepare(`INSERT INTO downloads (request_id, state, hash, protocol, title, size, items, grabbed_at, manual, path, progress, has_metadata)
    VALUES (?, 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(r.id, g.hash, upload ? 'upload' : 'torrent', g.title, g.size, JSON.stringify(g.items), Date.now(), g.manual, g.path, Number(upload), Number(upload))
  // no search beside it
  if (isBook(r.media_type)) updateBook(g.items[0]!, { phase: 'covered' })
  else if (r.available_at === null) updateRequest(r.id, { phase: 'covered' })
  checkSoon()
  return Number(lastInsertRowid)
}

// --- Magnet links

/** Answers what it did, in words. */
export async function addMagnet(admin: Account, id: number, link: string, bookId: number | null): Promise<string> {
  const r = requestFor(admin, id), hash = magnetHash(link.trim())
  if (!hash) throw new Refused('That is not a magnet link. It starts with "magnet:?xt=urn:btih:" and a hash of 40 or 32 characters.')
  const items = await itemsFor(r, bookId)
  return lock(id, async () => {
    requestFor(admin, id) // it may have been removed meanwhile
    if (downloadsOf(id).some((d) => isLive(d) && d.hash === hash)) throw new Refused('This Request already follows that torrent.')
    const [there] = await readTorrents([hash])
    if (!there) {
      const answer = await qbit.post<unknown>('/torrents/add', {
        urls: cleanMagnet(link.trim(), hash), category: CATEGORY[r.media_type],
        // LazyLibrarian only takes folders, so a single file gets one of its own
        ...(isBook(r.media_type) ? { ...ownFolder(hash), contentLayout: 'Subfolder' } : { autoTMM: 'true' }),
      })
      if (answer === 'Fails.') throw new HttpError('qBittorrent refused the magnet link', 200)
    }
    const downloadId = insert(r, { manual: 'magnet', title: there?.name ?? `Magnet ${hash}`, hash, size: Math.max(there?.size ?? 0, 0), path: null, items })
    const of = isBook(r.media_type) ? bookOf(download(downloadId)) : ''
    logMoment(id, 'grab', `Magnet added by the Admin${of}`, { hash, ...(there && { note: 'qBittorrent had this torrent already' }) })
    openStep(id, 'download', `Downloading${of}`, { hash }, downloadId)
    audit(admin.username, 'Magnet added', { request: id, title: r.title, hash, alreadyInQbittorrent: !!there })
    return there ? 'qBittorrent already has that torrent. Arrmy now imports it into this Request.' : 'Added. Arrmy imports it into this Request when it is finished.'
  })
}

// --- Uploads

const globals = globalThis as { arrmyUploading?: Set<number> } // shared: Next bundles route handlers apart
const busy = (globals.arrmyUploading ??= new Set())

/** One thing at a time with a Request's upload. */
async function alone<T>(id: number, work: () => Promise<T>): Promise<T> {
  if (busy.has(id)) throw new Refused('The last part is still being written. Try again in a moment.', 423)
  busy.add(id)
  try {
    return await work()
  } finally {
    busy.delete(id)
  }
}

/** Starts an upload, or goes on with the same one. Answers how many bytes are there already. */
export const startUpload = (admin: Account, id: number, file: { name: string; size: number; bookId: number | null }) => alone(id, async (): Promise<number> => {
  const r = requestFor(admin, id), name = safeName(file.name, r.media_type), { size, bookId } = file
  if (!Number.isSafeInteger(size) || size < 1) throw new Refused('That file is empty.')
  if (size > env.UPLOAD_MAX_GB * 1e9) throw new Refused(`That file is larger than ${env.UPLOAD_MAX_GB} GB, the most that can be uploaded.`, 413)
  let u = uploadOf(id)
  if (u && (u.name !== name || u.size !== size)) throw new Refused(`Another file is being uploaded to this Request: ${u.name}. Cancel that first.`, 409)
  if (isBook(r.media_type)) {
    if ((r.scope === 'title' ? booksOf(id)[0] : booksOf(id).find((b) => b.id === bookId))?.narrator) throw new Refused('A book with a chosen narrator takes a magnet link only: uploads are filed by LazyLibrarian, which knows no narrators.')
    const accepted = await acceptedBooks(r.media_type)
    if (!accepted.includes(extension(name))) throw new Refused(`LazyLibrarian is only set to file ${accepted.join(', ')}.`)
  }
  await itemsFor(r, bookId) // says now what would otherwise only come out after the upload
  const received = (u && await sizeOf(partOf(u))) ?? 0
  const disk = await statfs(env.UPLOADS_DIR).catch(() => { throw new Refused('The uploads folder is not there. Restart the Stack, so init makes it.', 503) })
  if (u) db().prepare('UPDATE uploads SET book_id = ? WHERE id = ?').run(bookId, u.id)
  else {
    db().prepare('INSERT INTO uploads (request_id, name, size, book_id, started_at) VALUES (?, ?, ?, ?, ?)').run(id, name, size, bookId, Date.now())
    u = uploadOf(id)!
  }
  // its own row is written first, so two that start at once see each other
  let reserved = 0
  for (const other of db().prepare('SELECT * FROM uploads WHERE id <> ?').all(u.id) as Upload[]) reserved += Math.max(other.size - (await sizeOf(partOf(other)) ?? 0), 0)
  // LazyLibrarian copies a file twice before the upload is deleted; Radarr and Sonarr only move it
  if (!fits(disk.bavail * disk.bsize, size - received + (isBook(r.media_type) ? 2 * size : 0), reserved)) {
    if (!received) await clearUpload(dirOf(u), `${u.name}.part`), forgetUpload(u.id)
    throw new Refused('There is not enough free space for that file.', 507)
  }
  await mkdir(dirOf(u), { recursive: true })
  await (await open(partOf(u), 'a')).close()
  return received
})

function current(admin: Account, id: number): Upload {
  requestFor(admin, id)
  const u = uploadOf(id)
  if (!u) throw new Refused('No upload is running for this Request. Start again.', 404)
  return u
}

/** Adds the bytes from offset on. They go to disk as they come in, and what arrived of a broken chunk counts. */
export const uploadChunk = (admin: Account, id: number, offset: number, body: ReadableStream | null) => alone(id, async (): Promise<number> => {
  const u = current(admin, id), part = partOf(u)
  let have = await sizeOf(part)
  if (have === null) throw new Refused('What was uploaded is gone. Start again.', 409, 0)
  if (offset !== have || !body) throw new Refused('That is not the next part of the file.', 409, have)
  await pipeline(Readable.fromWeb(body), async function* (chunks: AsyncIterable<Buffer>) {
    for await (const chunk of chunks) {
      if ((have! += chunk.length) > u.size) throw new Refused('The file is larger than was said.', 413)
      yield chunk
    }
  }, createWriteStream(part, { flags: 'r+', start: offset }))
  return have
})

/** The whole file is there: from here on it is a finished download. */
export const completeUpload = (admin: Account, id: number) => alone(id, async (): Promise<void> => {
  const u = current(admin, id), r = requestRow(id)!, whole = join(dirOf(u), u.name)
  const have = await sizeOf(partOf(u))
  // renamed already when Arrmy stopped right here
  if ((have ?? await sizeOf(whole)) !== u.size) throw new Refused('The file is not complete yet.', 409, have ?? 0)
  const items = await itemsFor(r, u.book_id)
  await lock(id, async () => {
    requestFor(admin, id)
    if (have !== null) await rename(partOf(u), whole)
    const downloadId = insert(r, { manual: 'upload', title: u.name, hash: null, size: u.size, path: dirOf(u), items })
    forgetUpload(u.id)
    const of = isBook(r.media_type) ? bookOf(download(downloadId)) : ''
    logMoment(id, 'grab', `File uploaded by the Admin${of}`, { file: u.name, size: u.size }, u.started_at)
    finished(downloadId, Date.now(), of)
    audit(admin.username, 'File uploaded', { request: id, title: r.title, file: u.name, size: u.size })
  })
})

export const cancelUpload = (admin: Account, id: number) => alone(id, async (): Promise<void> => {
  const u = current(admin, id)
  await clearUpload(dirOf(u), `${u.name}.part`)
  forgetUpload(u.id)
})
