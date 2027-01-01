// Files what the Admin gave a Request by hand, once it is there: a magnet's finished torrent, or an uploaded file. Radarr,
// Sonarr and LazyLibrarian do the naming and moving, told which title it is; a torrent's files are only ever copied.
import { arr } from '../apps/arr.ts'
import { HttpError } from '../apps/http.ts'
import { type BookType, lazylibrarian } from '../apps/lazylibrarian.ts'
import { qbit } from '../apps/qbit.ts'
import { appFor, appName, readTorrents } from '../requests/media.ts'
import { type BookMedia, GONE_AFTER, importStep, type MediaType } from '../requests/rules.ts'
import { checkSoon, closeStep, counts, type Download, download, openStepOf, patchStep, type RequestDbRow, updateDownload } from '../requests/store.ts'
import { bookFolder, chooseFiles, unmatchedFolder } from './rules.ts'
import { clearUpload, putBack } from './uploads.ts'

/** gone: its torrent was taken out of qBittorrent. */
export type Outcome = 'wait' | 'gone' | 'imported' | { refused: string }

const wait = (ms: number) => new Promise<void>((ok) => void setTimeout(ok, ms))

/** Takes a download of the Admin one step further. file: asks the app to import it. Call it inside lock(). */
export async function manualStep(d: Download, app: string, file: (d: Download) => Promise<Outcome>): Promise<Outcome> {
  const now = Date.now()
  if (d.absent_since !== null) return now - d.absent_since > GONE_AFTER ? 'gone' : 'wait'
  const step = importStep(d, true, now)
  if (step === 'wait' && d.command === null) return 'wait'
  if (step === 'give up') return { refused: d.reason ?? `${app} did not import it` }
  try {
    return await file(d)
  } catch (error) {
    if (!counts(error)) throw error // it is down: asked again in 30 seconds
    updateDownload(d.id, { import_tries: d.import_tries + 1, import_tried_at: now, reason: (error as Error).message, command: null })
    return 'wait'
  }
}

/** Closes a download of the Admin that was imported or refused. A refused upload stays where it is. */
export async function endManual(d: Download, outcome: 'imported' | { refused: string }, files?: unknown): Promise<void> {
  const now = Date.now()
  if (outcome === 'imported') {
    updateDownload(d.id, { state: 'imported', progress: 1, ended_at: now, reason: null })
    closeStep(d.request_id, 'import', files ? { files } : {}, d.id)
    if (d.manual === 'upload') await clearUpload(d.path!, d.title)
  } else {
    updateDownload(d.id, { state: 'dead', ended_at: now, reason: outcome.refused })
    closeStep(d.request_id, 'import', { failed: outcome.refused, ...(d.path && { file: d.path }) }, d.id)
  }
}

/** The Problem of a refused one: what the Admin reads. */
export const refusal = (title: string, app: string, d: Download, why: string) => ({
  summary: `${title} was ${d.manual === 'upload' ? 'uploaded' : 'downloaded from a magnet link'} but ${app} did not import it`,
  detail: { why, file: d.title, at: download(d.id).path, hash: d.hash, note: d.manual === 'upload' ? 'The file is still there. Arrmy does not delete it.' : 'The torrent is still in qBittorrent. Arrmy does not touch it.' },
})

// --- Movies and shows

/** Where the files are, and null while qBittorrent still moves or checks them. */
async function torrentAt(d: Download) {
  const [t] = await readTorrents([d.hash!])
  return !t || t.progress < 1 || /^(moving|checking)/.test(t.state) ? null : t
}

const under = (path: string, folder: string) => path === folder || path.startsWith(`${folder.replace(/\/$/, '')}/`)

/** What the app imported out of this path since the download was given. */
async function importedFrom(type: MediaType, appId: number, path: string, since: number) {
  const rows = await arr(appFor(type)).get<any[]>(type === 'movie' ? `/history/movie?movieId=${appId}` : `/history/series?seriesId=${appId}`)
  return rows.filter((h) => h.eventType === 'downloadFolderImported' && Date.parse(h.date) >= since - 5_000 && under(String(h.data?.droppedPath ?? ''), path))
    .map((h) => ({ file: h.data.importedPath, quality: h.quality?.quality?.name ?? null, languages: (h.languages ?? []).map((l: any) => l.name) }))
}

const running = async (type: MediaType, command: number) =>
  ['queued', 'started'].includes(await arr(appFor(type)).get<{ status: string }>(`/command/${command}`).then((c) => c.status, (error) => {
    if (error instanceof HttpError && error.status === 404) return 'forgotten' // the app restarted
    throw error
  }))

/** Has Radarr or Sonarr import the files into this very title, whatever the release is called. */
export const fileVideo = (r: RequestDbRow, appId: number, hasFile: boolean, done: (files: unknown) => void) => async (d: Download): Promise<Outcome> => {
  const type = r.media_type, movie = type === 'movie', api = arr(appFor(type), 120_000)
  const path = d.path ?? (await torrentAt(d))?.content_path
  if (!path) return 'wait'
  const result = async (): Promise<Outcome | null> => {
    const files = await importedFrom(type, appId, path, d.grabbed_at)
    if (files.length) done(files)
    return files.length ? 'imported' : null
  }
  if (d.command !== null) {
    if (await running(type, d.command)) return 'wait'
    return (await result()) ?? { refused: `${appName(type)} tried and imported nothing. Its own log says why` }
  }
  updateDownload(d.id, { path })
  // the app may have recognised the torrent in its category and imported it by itself
  const already = await result()
  if (already) return already

  // without the title's id: given one, the app lists what the library has instead of this folder
  const found = await api.get<any[]>(`/manualimport?${new URLSearchParams({ folder: path, filterExistingFiles: 'false' })}`)
  if (!found.length) return { refused: `${appName(type)} finds no video file in ${path}` }
  const bound = movie ? { movieId: appId } : { seriesId: appId, episodeIds: [] }
  // asked again, now as files of this title
  const seen = await api.post<any[]>('/manualimport', found.map((f) => ({
    ...bound, path: f.path, quality: f.quality, languages: f.languages ?? [], releaseGroup: f.releaseGroup, indexerFlags: f.indexerFlags ?? 0,
    ...(!movie && { releaseType: f.releaseType }), ...(d.hash && { downloadId: d.hash }),
  })))
  const { chosen, skipped } = chooseFiles(seen.map((f, i) => ({
    raw: f, path: String(f.path), size: found[i]?.size ?? 0, ready: !!f.quality, items: movie ? [appId] : (f.episodes ?? []).map((e: any) => e.id as number),
    hasFile: movie ? hasFile : (f.episodes ?? []).some((e: any) => e.hasFile), reasons: (f.rejections ?? []).map((x: any) => String(x.reason ?? x)),
  })), movie)
  const log = openStepOf(r.id, 'import', d.id)
  if (log && skipped.length) patchStep(log, { 'Not imported': skipped })
  if (!chosen.length) return { refused: skipped.slice(0, 5).map((s) => `${s.file}: ${s.why}`).join('. ') }
  const { id } = await api.post<{ id: number }>('/command', {
    name: 'ManualImport',
    importMode: d.manual === 'upload' ? 'move' : 'copy', // copy is a hard link here, and the torrent keeps seeding
    files: chosen.map(({ raw, items }) => ({
      path: raw.path, quality: raw.quality, languages: raw.languages, releaseGroup: raw.releaseGroup, indexerFlags: raw.indexerFlags ?? 0,
      ...(movie ? { movieId: appId } : { seriesId: appId, episodeIds: items, releaseType: raw.releaseType }), ...(d.hash && { downloadId: d.hash }),
    })),
  })
  updateDownload(d.id, { command: id, import_tries: d.import_tries + 1, import_tried_at: Date.now() })
  // mostly a rename or a hard link, so usually done at once
  let busy = true
  for (let i = 0; i < 5 && (busy = await running(type, id)); i++) await wait(1_000)
  checkSoon()
  // a finished command does not start again, so only one still running is asked about once more
  if (busy && await running(type, id)) return 'wait'
  return (await result()) ?? { refused: `${appName(type)} tried and imported nothing. Its own log says why` }
}

// --- Books

/** The extensions LazyLibrarian is set to file. */
export const acceptedBooks = async (type: BookMedia) =>
  (await lazylibrarian.readCFG('General', type === 'ebook' ? 'EBOOK_TYPE' : 'AUDIOBOOK_TYPE')).toLowerCase().split(/[\s,]+/).filter(Boolean)

const filesOf = async (hash: string) => (await qbit.get<{ name: string }[]>('/torrents/files', { hash: hash.toLowerCase() })).map((f) => f.name)
const inside = (savePath: string, folder: string) => `${savePath.replace(/\/$/, '')}/${folder}`

/** Where a book lies in a finished torrent LazyLibrarian could not match; '' when there is nothing to import. */
export async function unmatchedAt(d: Download, type: BookMedia, title: string): Promise<string> {
  const t = await torrentAt(d)
  const folder = t && unmatchedFolder(await filesOf(d.hash!), type, await acceptedBooks(type), title)
  return folder ? inside(t.save_path!, folder) : ''
}

/** Has LazyLibrarian file it as this book. Whether it did shows in its list of books, which the loop reads. */
export const fileBook = (type: BookMedia, bookId: string) => async (d: Download): Promise<Outcome> => {
  let dir = d.path
  if (!dir) {
    const t = await torrentAt(d)
    if (!t) return 'wait'
    const found = bookFolder(await filesOf(d.hash!), type, await acceptedBooks(type))
    if ('refused' in found) return found
    dir = inside(t.save_path!, found.folder)
    updateDownload(d.id, { path: dir })
  }
  updateDownload(d.id, { import_tries: d.import_tries + 1, import_tried_at: Date.now() })
  // shortcut: the loop waits while LazyLibrarian copies the files; hand it to a worker of its own if big audiobooks hold up the rest
  const filed = await lazylibrarian.importBook(bookId, TYPE[type], dir)
  if (d.manual === 'upload') await putBack(dir)
  if (!filed) return { refused: 'LazyLibrarian would not file it. Its own log says why' }
  checkSoon()
  return 'wait'
}
const TYPE: Record<BookMedia, BookType> = { audiobook: 'AudioBook', ebook: 'eBook' }
