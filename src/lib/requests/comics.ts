// Comic Requests: Arrmy adds the volume to Kapowarr, which downloads and files the issues. Kapowarr itself only watches
// for new releases, so Arrmy asks it to search again for the ones it has not found.
import { HttpError } from '../apps/http.ts'
import { kapowarr } from '../apps/kapowarr.ts'
import { db } from '../db.ts'
import { openProblem, resolveProblemsOf } from '../problems.ts'
import { type ComicInfo, type Listed, readList, readQueue, readResults, readVolume, type Volume } from './comicrules.ts'
import { complete, type Entry, isActive, mangaProblem, plainErrors } from './mangarules.ts'
import { backoff, ERROR_BACKOFF, MAX_FAILED_SEARCHES, SEARCH_BACKOFF } from './rules.ts'
import { attempt, counts, lock, logMoment, type RequestDbRow, requestRow, shared, updateRequest } from './store.ts'

export const COMIC_ROOT = '/data/media/comics/comics'
/** How long an add that got no answer is left to finish before it is sent again: Kapowarr would take the volume twice. */
const ADD_WAIT = 10 * 60_000

/** requests.comic: what the search said, and where the issues stand. */
export type ComicData = ComicInfo & {
  have: number; total: number; downloading: boolean; started: boolean; seen: string; movedAt: number
  /** When Kapowarr was last asked to search, and how often since an issue last arrived. */
  searched: number; searches: number
  /** When an add was sent that has had no answer. */
  adding?: number
  /** Kapowarr's counts when an Available volume was last read. */
  listed?: string
  /** Kapowarr had the volume before this Request: Remove leaves it there. */
  adopted?: boolean
}
export const comicOf = (r: RequestDbRow): ComicData => JSON.parse(r.comic!)

const volumeList = async () => readList(await kapowarr().get('/volumes'))
const queue = async () => readQueue(await kapowarr().get('/activity/queue'))
const volume = async (id: number) => readVolume(await kapowarr().get(`/volumes/${id}`), new Date().toISOString().slice(0, 10))
const search = (id: number) => kapowarr().post('/system/tasks', { cmd: 'auto_search', volume_id: id })

/** The search's results (by name, or cv:<id>), each with whether the library has every issue already. */
export async function findComics(term: string): Promise<(ComicInfo & { owned: boolean })[]> {
  const found = readResults(await kapowarr(15_000).get(`/volumes/search?query=${encodeURIComponent(term)}`))
  const have = found.some((c) => c.inLibrary) ? await volumeList() : []
  return found.map(({ inLibrary, ...c }) => ({ ...c, owned: have.some((v) => v.cvId === c.id && v.issues > 0 && v.downloaded >= v.issues) }))
}

/** An existing volume is monitored in full and searched, as a new one is; one the Admin left unmonitored stays so. */
async function adopt(v: Listed): Promise<void> {
  if (!v.monitored) return
  await kapowarr().put(`/volumes/${v.id}`, { monitoring_scheme: 'all' })
  await search(v.id)
}

async function addVolume(r: RequestDbRow, have: Listed | undefined, sending: (at?: number) => void): Promise<{ id: number; adopted: boolean }> {
  if (have) {
    await adopt(have)
    return { id: have.id, adopted: true }
  }
  const root = (await kapowarr().get<{ id: number; folder: string }[]>('/rootfolder')).find((f) => f.folder?.replace(/\/$/, '') === COMIC_ROOT)
  if (!root) throw new Error('Kapowarr has no comics folder yet: waiting for the Wiring')
  let added: { id?: unknown }
  sending(Date.now())
  try {
    // it asks ComicVine for every issue before it answers. Without special_version 'auto' it takes every volume for a normal one
    added = await kapowarr(120_000).post<{ id?: unknown }>('/volumes', {
      comicvine_id: r.external_id, root_folder_id: root.id, monitor: true, monitoring_scheme: 'all', monitor_new_issues: true, special_version: 'auto', auto_search: true,
    })
  } catch (error) {
    // no answer: it may still be adding
    if (!(error instanceof HttpError)) throw error
    sending(undefined)
    if (!/VolumeAlreadyAdded/.test(error.message)) throw error
    const found = (await volumeList()).find((v) => v.cvId === r.external_id)
    if (!found) throw error
    await adopt(found)
    return { id: found.id, adopted: true }
  }
  if (!Number.isSafeInteger(added?.id)) throw new HttpError('kapowarr answered with something unexpected', 500)
  return { id: added.id as number, adopted: false }
}

type Read = { volumes: () => Promise<Listed[]>; queue: () => Promise<Entry[]> }

async function follow(r: RequestDbRow, read: Read): Promise<void> {
  const data = comicOf(r), now = Date.now()
  const save = (change: Partial<ComicData>) => updateRequest(r.id, { comic: JSON.stringify(Object.assign(data, change)) })
  const listed = (await read.volumes()).find((x) => x.cvId === r.external_id)
  // once Available it stays so: only the count follows the new issues
  if (r.available_at !== null) {
    const key = listed && `${listed.downloaded} ${listed.issues}`
    if (!listed || key === data.listed) return
    const { have, total } = await volume(listed.id)
    return save({ have, total, listed: key })
  }
  if (!r.added || !listed || data.adding) {
    if (!listed && data.adding && now - data.adding < ADD_WAIT) return
    // one that turns up after an add without an answer is Arrmy's own
    const { id, adopted } = listed && data.adding ? { id: listed.id, adopted: false } : await addVolume(r, listed, (adding) => save({ adding }))
    updateRequest(r.id, { added: 1, app_id: id })
    save({ movedAt: now, searched: now, searches: 0, adopted, adding: undefined })
    if (!r.added) logMoment(r.id, 'added', 'Looking for issues', {}, r.asked_at)
    return
  }
  const v: Volume = await volume(listed.id)
  const entries = (await read.queue()).filter((e) => e.seriesId === v.id), active = entries.filter(isActive)
  const seen = `${v.have} ${active.reduce((sum, e) => sum + e.progress, 0).toFixed(3)}`
  if (v.have > data.have) {
    for (const kind of ['nothing-found', 'download-stuck']) resolveProblemsOf(r.id, 'Issues are arriving', { kind })
  }
  const downloading = v.have > 0 || active.length > 0
  if (downloading && !data.started) logMoment(r.id, 'download', 'Downloading issues')
  save({
    have: v.have, total: v.total, downloading, started: data.started || downloading,
    ...(seen !== data.seen && { seen, movedAt: now }), ...(v.have > data.have && { searches: 0 }),
  })
  // another record than the one Arrmy added: someone else's
  if (r.app_id !== v.id) {
    updateRequest(r.id, { app_id: v.id })
    save({ adopted: true })
  }

  if (complete(v)) {
    updateRequest(r.id, { available_at: now })
    logMoment(r.id, 'available', 'Ready to read', { totalMs: now - r.asked_at, files: v.have }, r.asked_at)
    return resolveProblemsOf(r.id, 'It became Available')
  }
  // nothing released yet: nothing to find
  if (!v.total) return save({ movedAt: now })
  if (v.monitored && !active.length && now - data.searched >= backoff(SEARCH_BACKOFF, data.searches + 1)) {
    await search(v.id)
    save({ searched: now, searches: data.searches + 1 })
  }
  const kind = mangaProblem(entries, now - data.movedAt)
  if (!kind) return
  openProblem(kind, kind === 'nothing-found' ? `No issue of ${r.title} has been found for a long time` : `The downloads of ${r.title} are not moving`,
    { issues: `${v.have} of ${v.total}`, volume: v.id }, r.id)
}

const limited = (error: unknown) => error instanceof HttpError && error.status === 509
/** Kapowarr is too slow, or ComicVine has had enough: asking for the next Request would only add to it. */
const stops = (error: unknown) => limited(error) || /aborted due to timeout/.test((error as Error).message)

async function step(id: number, read: Read): Promise<void> {
  const r = requestRow(id)
  if (!r || r.removing) return
  if (r.failed_searches && Date.now() - r.searched_at! < backoff(ERROR_BACKOFF, r.failed_searches)) return
  try {
    await follow(r, read)
  } catch (error) {
    // an app that is down is waited for; one that answers and cannot is a Problem after a few tries
    if (counts(error)) {
      const failed = r.failed_searches + 1
      updateRequest(id, { failed_searches: failed, searched_at: Date.now() })
      if (failed >= MAX_FAILED_SEARCHES && r.available_at === null) openProblem('search-failing', `Kapowarr keeps failing for ${r.title}`, { tries: failed, error: plainErrors([(error as Error).message])[0] }, id)
    } else if (stops(error)) updateRequest(id, { searched_at: Date.now() }) // to the back of the line
    throw error
  }
  if (requestRow(id)?.failed_searches) {
    updateRequest(id, { failed_searches: 0 })
    resolveProblemsOf(id, 'Kapowarr answers again', { kind: 'search-failing' })
  }
}

export async function reconcileComics(): Promise<void> {
  const rows = db().prepare("SELECT id FROM requests WHERE media_type = 'comic' AND removing = 0 ORDER BY searched_at, id").all() as { id: number }[]
  // Kapowarr is asked for its list and queue once a round, however many Requests there are
  let volumes: Promise<Listed[]> | undefined, entries: Promise<Entry[]> | undefined
  const read: Read = { volumes: () => (volumes ??= volumeList()), queue: () => (entries ??= queue()) }
  for (const { id } of rows) {
    let stop: unknown
    await attempt(`request ${id}`, () => lock(id, () => step(id, read)).catch((error) => {
      if (stops(error)) stop = error
      throw error
    }))
    if (limited(stop)) shared().comicsAt = Date.now() + 10 * 60_000
    if (stop) return
  }
}

const IDLE_ROUND = 10 * 60_000

/** Every 30 seconds, every 10 minutes while every Request is Available, beside the loop, so a slow Kapowarr holds up nothing else. */
export async function comicRound(): Promise<void> {
  const state = shared()
  if (state.readingComics || Date.now() < state.comicsAt) return
  state.readingComics = true
  state.comicsAt = Date.now() + 30_000
  try {
    await reconcileComics()
    // all Available: only the counts can change, and a new Request or a finished download asks for a round at once (checkSoon)
    if (state.comicsAt && !db().prepare("SELECT 1 FROM requests WHERE media_type = 'comic' AND removing = 0 AND available_at IS NULL").get()) state.comicsAt = Math.max(state.comicsAt, Date.now() + IDLE_ROUND)
  } finally {
    state.readingComics = false
  }
}

/** The Admin's "Search again". */
export async function searchComic(r: RequestDbRow): Promise<void> {
  updateRequest(r.id, { failed_searches: 0 })
  // by ComicVine's id: Kapowarr can give its own to another volume
  const v = (await volumeList()).find((x) => x.cvId === r.external_id)
  if (v) await search(v.id)
}

const gone = (error: unknown) => {
  if (!(error instanceof HttpError && error.status === 404)) throw error
}

/**
 * Stops the downloads of a volume Arrmy added and takes it out of Kapowarr; one that was there before is left as it is.
 * Its files stay: delete_folder is left at Kapowarr's false.
 */
export async function removeVolume(r: RequestDbRow): Promise<void> {
  const { adopted, adding } = comicOf(r)
  if (adopted || (!r.added && !adding)) return
  const v = (await volumeList()).find((x) => x.cvId === r.external_id && (adding || x.id === r.app_id))
  if (!v) {
    // forgetting it now would leave it in Kapowarr
    if (adding && Date.now() - adding < ADD_WAIT) throw new Error('Kapowarr is still adding this comic. Try again in a few minutes.')
    return
  }
  // unmonitored first, so nothing new is grabbed meanwhile
  await kapowarr().put(`/volumes/${v.id}`, { monitored: false })
  for (const e of (await queue()).filter((x) => x.seriesId === v.id)) await kapowarr().del(`/activity/queue/${e.id}`).catch(gone)
  await kapowarr().del(`/volumes/${v.id}?delete_folder=false`).catch((error) => {
    if (/ForVolumeRunning|VolumeDownloadedFor/.test((error as Error).message)) throw new Error('Kapowarr is still busy with this comic. Try again in a minute.')
    gone(error)
  })
}
