// Manga Requests: Arrmy adds the series to Mangarr once, and Mangarr finds, downloads and files the chapters by itself.
import { HttpError } from '../apps/http.ts'
import { mangarr } from '../apps/mangarr.ts'
import { db } from '../db.ts'
import { openProblem, resolveProblemsOf } from '../problems.ts'
import {
  complete, type Entry, isActive, type MangaInfo, mangaProblem, plainErrors, readEntries, readResults, readSeries, readSeriesList, type Series,
} from './mangarules.ts'
import { backoff, ERROR_BACKOFF, MAX_FAILED_SEARCHES } from './rules.ts'
import { attempt, counts, lock, logMoment, type RequestDbRow, requestRow, shared, updateRequest } from './store.ts'

export const MANGA_ROOT = '/data/media/comics/manga'
/** How long an add that got no answer is left to finish before it is sent again. */
const ADD_WAIT = 10 * 60_000

/** requests.manga: what the search said, and where the chapters stand. seen and movedAt tell how long nothing moved. */
export type MangaData = MangaInfo & {
  have: number; total: number; downloading: boolean; started: boolean; seen: string; movedAt: number
  /** When an add was sent that has had no answer. */
  adding?: number
  /** Mangarr had the series before this Request: Remove leaves it there. */
  adopted?: boolean
}
export const mangaOf = (r: RequestDbRow): MangaData => JSON.parse(r.manga!)

const seriesList = async () => readSeriesList(await mangarr().get('/series'))
const queue = async () => readEntries(await mangarr().get('/queue'))

/** The search's results, each with whether the library has every chapter already. */
export async function findManga(term: string): Promise<(MangaInfo & { owned: boolean })[]> {
  const found = readResults(await mangarr(20_000).get(`/search/metadata?q=${encodeURIComponent(term)}&provider=mangaupdates`))
  const have = found.some((m) => m.inLibrary) ? await seriesList() : []
  return found.map((m) => ({ ...m, owned: have.some((s) => s.muId === m.id && complete(s)) }))
}

/** An existing series is monitored in full and searched, as a new one is; one the Admin left unmonitored stays so. */
async function adopt(s: Series): Promise<void> {
  if (!s.monitored) return
  await mangarr().put('/series/editor', { series_ids: [s.id], monitored: true, monitor_mode: 'all' })
  await searchSeries(s.id)
}

const searchSeries = (id: number) => mangarr().post('/series/editor/refresh', { series_ids: [id], search_missing: true })

async function addSeries(r: RequestDbRow, info: MangaData, have: Series | undefined, sending: (at?: number) => void): Promise<{ series: Series; adopted: boolean }> {
  if (have) {
    await adopt(have)
    return { series: have, adopted: true }
  }
  const root = (await mangarr().get<{ id: number; path: string }[]>('/rootfolders')).find((f) => f.path?.replace(/\/$/, '') === MANGA_ROOT)
  if (!root) throw new Error('Mangarr has no manga folder yet: waiting for the Wiring')
  sending(Date.now())
  try {
    // it asks MangaUpdates before it answers
    return { adopted: false, series: readSeries(await mangarr(90_000).post('/series', {
      mangaupdates_id: r.external_id, root_folder_id: root.id, monitored: true, monitor_mode: 'all', search_now: true,
      english_title: info.englishTitle, alt_titles: info.altTitles,
    })) }
  } catch (error) {
    // no answer: it may still be adding
    if (!(error instanceof HttpError)) throw error
    sending(undefined)
    if (error.status !== 409) throw error
    const found = (await seriesList()).find((s) => s.muId === r.external_id)
    if (!found) throw error
    await adopt(found)
    return { series: found, adopted: true }
  }
}

type Read = { series: () => Promise<Series[]>; queue: () => Promise<Entry[]> }

async function follow(r: RequestDbRow, read: Read): Promise<void> {
  const data = mangaOf(r), now = Date.now()
  const save = (change: Partial<MangaData>) => updateRequest(r.id, { manga: JSON.stringify(Object.assign(data, change)) })
  let s = (await read.series()).find((x) => x.muId === r.external_id)
  // once Available it stays so: only the count follows the new chapters
  if (r.available_at !== null) return s && save({ have: s.have, total: s.total })
  if (!r.added || !s || data.adding) {
    if (!s && data.adding && now - data.adding < ADD_WAIT) return
    // one that turns up after an add without an answer is Arrmy's own
    const { series, adopted } = s && data.adding ? { series: s, adopted: false } : await addSeries(r, data, s, (adding) => save({ adding }))
    updateRequest(r.id, { added: 1, app_id: series.id })
    save({ movedAt: now, adopted, adding: undefined })
    if (!r.added) logMoment(r.id, 'added', 'Looking for chapters', {}, r.asked_at)
    return
  }
  const entries = (await read.queue()).filter((e) => e.seriesId === s.id), active = entries.filter(isActive)
  const seen = `${s.have} ${active.reduce((sum, e) => sum + e.progress, 0).toFixed(3)}`
  if (s.have > data.have) {
    for (const kind of ['nothing-found', 'download-stuck']) resolveProblemsOf(r.id, 'Chapters are arriving', { kind })
  }
  const downloading = s.have > 0 || active.length > 0
  if (downloading && !data.started) logMoment(r.id, 'download', 'Downloading chapters')
  save({ have: s.have, total: s.total, downloading, started: data.started || downloading, ...(seen !== data.seen && { seen, movedAt: now }) })
  // another record than the one Arrmy added: someone else's
  if (r.app_id !== s.id) {
    updateRequest(r.id, { app_id: s.id })
    save({ adopted: true })
  }

  if (complete(s)) {
    // the chapter list may still be growing while Mangarr looks the series up
    const detail = await mangarr().get<{ refreshing?: unknown }>(`/series/${s.id}`)
    if (typeof detail?.refreshing !== 'boolean') throw new HttpError('mangarr answered with something unexpected', 500)
    if (detail.refreshing) return
    updateRequest(r.id, { available_at: now })
    logMoment(r.id, 'available', 'Ready to read', { totalMs: now - r.asked_at, files: s.have }, r.asked_at)
    return resolveProblemsOf(r.id, 'It became Available')
  }
  const kind = mangaProblem(entries, now - data.movedAt)
  if (!kind) return
  openProblem(kind, kind === 'nothing-found' ? `No chapter of ${r.title} has been found for a long time` : `The downloads of ${r.title} are not moving`,
    { chapters: `${s.have} of ${s.total}`, errors: plainErrors(entries.map((e) => e.error)), series: s.id }, r.id)
}

async function step(id: number, read: Read): Promise<void> {
  const r = requestRow(id)
  if (!r || r.removing) return
  if (r.failed_searches && Date.now() - r.searched_at! < backoff(ERROR_BACKOFF, r.failed_searches)) return
  try {
    await follow(r, read)
  } catch (error) {
    // an app that is down is waited for; one that answers and cannot is a Problem after a few tries
    if (counts(error) && r.available_at === null) {
      const failed = r.failed_searches + 1
      updateRequest(id, { failed_searches: failed, searched_at: Date.now() })
      if (failed >= MAX_FAILED_SEARCHES) openProblem('search-failing', `Mangarr keeps failing for ${r.title}`, { tries: failed, error: plainErrors([(error as Error).message])[0] }, id)
    }
    throw error
  }
  if (requestRow(id)?.failed_searches) {
    updateRequest(id, { failed_searches: 0 })
    resolveProblemsOf(id, 'Mangarr answers again', { kind: 'search-failing' })
  }
}

export async function reconcileManga(): Promise<void> {
  const rows = db().prepare("SELECT id FROM requests WHERE media_type = 'manga' AND removing = 0").all() as { id: number }[]
  // Mangarr is asked for its list and queue once a round, however many Requests there are
  let series: Promise<Series[]> | undefined, entries: Promise<Entry[]> | undefined
  const read: Read = { series: () => (series ??= seriesList()), queue: () => (entries ??= queue()) }
  for (const { id } of rows) await attempt(`request ${id}`, () => lock(id, () => step(id, read)))
}

const IDLE_ROUND = 10 * 60_000

/** Every 30 seconds, every 10 minutes while every Request is Available, beside the loop, so a slow Mangarr holds up nothing else. */
export async function mangaRound(): Promise<void> {
  const state = shared()
  if (state.readingManga || Date.now() < state.mangaAt) return
  state.readingManga = true
  state.mangaAt = Date.now() + 30_000
  try {
    await reconcileManga()
    // all Available: only the counts can change, and a new Request or a finished download asks for a round at once (checkSoon)
    if (state.mangaAt && !db().prepare("SELECT 1 FROM requests WHERE media_type = 'manga' AND removing = 0 AND available_at IS NULL").get()) state.mangaAt = Math.max(state.mangaAt, Date.now() + IDLE_ROUND)
  } finally {
    state.readingManga = false
  }
}

/** The Admin's "Search again". */
export async function searchManga(r: RequestDbRow): Promise<void> {
  updateRequest(r.id, { failed_searches: 0 })
  if (r.app_id !== null) await searchSeries(r.app_id)
}

/**
 * Stops the downloads of a series Arrmy added and takes it out of Mangarr; one that was there before is left as it is.
 * Its files stay: Arrmy cannot and must not delete them.
 */
export async function removeSeries(r: RequestDbRow): Promise<void> {
  const { adopted, adding } = mangaOf(r)
  if (adopted || (!r.added && !adding)) return
  const s = (await seriesList()).find((x) => x.muId === r.external_id && (adding || x.id === r.app_id))
  if (!s) {
    // forgetting it now would leave it in Mangarr
    if (adding && Date.now() - adding < ADD_WAIT) throw new Error('Mangarr is still adding this manga. Try again in a few minutes.')
    return
  }
  // unmonitored first, so nothing new is grabbed meanwhile
  await mangarr().put('/series/editor', { series_ids: [s.id], monitored: false })
  const ids = (await queue()).filter((e) => e.seriesId === s.id && (isActive(e) || e.status === 'failed')).map((e) => e.id)
  if (ids.length) await mangarr().post('/queue/remove', { ids })
  await mangarr().del(`/series/${s.id}`).catch((error) => {
    if (!(error instanceof HttpError && error.status === 404)) throw error
  })
}
