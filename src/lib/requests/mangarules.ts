// Decisions about manga Requests, and reading what Mangarr says, without I/O.
import { HttpError } from '../apps/http.ts'
import { NO_PROGRESS_LIMIT, SEARCH_BACKOFF } from './rules.ts'

/** As long as the whole backoff of the other searches, after which "nothing found" is a Problem. */
export const NOTHING_WAIT = SEARCH_BACKOFF.reduce((a, b) => a + b, 0)

/** What a search says of a series. Kept on the Request, so its page needs no second look. */
export type MangaInfo = {
  id: number; title: string; year: number | null; cover: string | null; overview: string; genres: string[]
  englishTitle: string; altTitles: string[]; inLibrary: boolean
  /** Ongoing or complete, and the chapters and volumes known, in words. */
  about: string
}
export type Series = { id: number; muId: number | null; have: number; total: number; monitored: boolean }
export type Entry = { seriesId: number | null; id: number; status: string; progress: number; error: string }

// an app that answers but not as expected counts as one that cannot do it: retried, then a Problem
const odd = () => new HttpError('mangarr answered with something unexpected', 500)
const list = (x: unknown): any[] => {
  if (!Array.isArray(x)) throw odd()
  return x
}
const whole = (x: unknown): number => {
  if (!Number.isSafeInteger(x) || (x as number) < 0) throw odd()
  return x as number
}
const text = (x: unknown, most: number) => (typeof x === 'string' ? x.slice(0, most) : '')
const count = (x: unknown) => (Number.isSafeInteger(x) && (x as number) > 0 ? (x as number) : 0)

/** MangaUpdates' image host only: the browser loads a cover itself, so no other host gets to see who is looking. */
const coverOf = (url: unknown) => {
  const parsed = typeof url === 'string' && url.length <= 2000 ? URL.parse(url) : null
  return parsed?.protocol === 'https:' && parsed.host === 'cdn.mangaupdates.com' ? parsed.href : null
}

/** A source's own words, for a Problem the Doctarr reads: no links or control characters, and short. */
export const plainErrors = (errors: string[]) => [...new Set(errors.map((e) =>
  e.replace(/\b(?:[a-z][a-z0-9+.-]*:(?:\/\/|\?)|www\.)\S*/gi, '').replace(/[\p{C}\p{Zl}\p{Zp}\s]+/gu, ' ').trim().slice(0, 120)).filter(Boolean))].slice(0, 3)

/** A MangaUpdates id: up to 15 digits. */
export const isMangaId = (id: unknown): id is number => Number.isSafeInteger(id) && (id as number) > 0 && (id as number) < 1e15

const STATUS_WORDS: Record<string, string> = { releasing: 'Ongoing', finished: 'Complete', hiatus: 'On hiatus', cancelled: 'Cancelled', not_yet_released: 'Not released yet' }

export function readResults(found: unknown): MangaInfo[] {
  return list(found).slice(0, 30).flatMap((x) => {
    const id = /^[1-9]\d{0,14}$/.test(x?.provider_id) ? Number(x.provider_id) : 0
    const title = text(x?.preferred_title, 300) || text(x?.title, 300)
    if (!id || !title) return []
    const chapters = count(x.total_chapters), volumes = count(x.total_volumes)
    return [{
      id, title, year: count(x.year) || null, cover: coverOf(x.cover_url),
      overview: text(x.description, 4000), genres: Array.isArray(x.genres) ? x.genres.slice(0, 3).map((g: unknown) => text(g, 50)) : [],
      englishTitle: text(x.english_title, 300), altTitles: Array.isArray(x.alt_titles) ? x.alt_titles.slice(0, 30).map((t: unknown) => text(t, 300)).filter(Boolean) : [],
      inLibrary: x.in_library === true,
      about: [STATUS_WORDS[x.status], chapters && `${chapters} chapter${chapters === 1 ? '' : 's'} known`, volumes && `${volumes} volume${volumes === 1 ? '' : 's'}`].filter(Boolean).join(', '),
    }]
  })
}

export const readSeries = (x: any): Series => ({ id: whole(x?.id), muId: isMangaId(x.mangaupdates_id) ? x.mangaupdates_id : null, have: whole(x.downloaded_count), total: whole(x.chapter_count), monitored: x.monitored !== false })
export const readSeriesList = (x: unknown): Series[] => list(x).map(readSeries)
export const readEntries = (x: unknown): Entry[] => list(x).map((e) => {
  if (typeof e?.status !== 'string') throw odd()
  return { id: whole(e.id), seriesId: e.series_id ?? null, status: e.status, progress: Number(e.progress) || 0, error: text(e.error, 300) }
})

export const isActive = (e: Entry) => ['queued', 'downloading', 'importing'].includes(e.status)
export const complete = (s: { have: number; total: number }) => s.total > 0 && s.have >= s.total

/** Which Problem a series that is not complete has, if any. idle: how long no chapter arrived and nothing moved. */
export function mangaProblem(entries: Entry[], idle: number): 'download-stuck' | 'nothing-found' | null {
  const active = entries.some(isActive)
  if (!active && entries.some((e) => e.status === 'failed') && idle >= NO_PROGRESS_LIMIT) return 'download-stuck'
  // queued entries wait their turn behind other series, so they get the long wait
  return idle < NOTHING_WAIT ? null : active ? 'download-stuck' : 'nothing-found'
}
