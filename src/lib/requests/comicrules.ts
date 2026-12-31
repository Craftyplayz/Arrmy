// Reading what Kapowarr says about comic volumes, without I/O. ComicVine's text is data: cut to length, no HTML.
import { HttpError } from '../apps/http.ts'
import type { Entry } from './mangarules.ts'

/** What a search says of a volume. Kept on the Request, so its page needs no second look. */
export type ComicInfo = { id: number; title: string; year: number | null; cover: string | null; overview: string; publisher: string | null; about: string }
/** A volume as Kapowarr's library list has it. issues counts the unreleased ones too. */
export type Listed = { id: number; cvId: number; monitored: boolean; issues: number; downloaded: number }
export type Volume = { id: number; monitored: boolean; have: number; total: number }

const odd = () => new HttpError('kapowarr answered with something unexpected', 500)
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

/** A ComicVine volume id: up to 9 digits. */
export const isComicId = (id: unknown): id is number => Number.isSafeInteger(id) && (id as number) > 0 && (id as number) < 1e9

/** ComicVine's image host only: a browser may load a cover itself. */
const coverOf = (url: unknown) => {
  const parsed = typeof url === 'string' && url.length <= 2000 ? URL.parse(url) : null
  return parsed?.protocol === 'https:' && parsed.host === 'comicvine.gamespot.com' ? parsed.href : null
}

/** ComicVine describes a volume in HTML. */
const prose = (html: unknown) => text(html, 20_000)
  .replace(/<\/(p|h\d|li|ul|ol|div)>|<br\s*\/?>/gi, ' ').replace(/<[^<>]*>/g, '')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
  .replace(/\s+/g, ' ').trim().slice(0, 4000)

/** libraryId: Kapowarr's own id of a volume it has already. */
export function readResults(found: unknown): (ComicInfo & { inLibrary: boolean })[] {
  return list(found).slice(0, 30).flatMap((x) => {
    const id = x?.comicvine_id, title = text(x?.title, 300)
    if (!isComicId(id) || !title) return []
    const issues = count(x.issue_count)
    return [{
      id, title, year: count(x.year) || null, cover: coverOf(x.cover_link), overview: prose(x.description),
      publisher: text(x.publisher, 100) || null, about: issues ? `${issues} issue${issues === 1 ? '' : 's'}` : '', inLibrary: count(x.already_added) > 0,
    }]
  })
}

export const readList = (x: unknown): Listed[] => list(x).map((v) => ({
  id: whole(v?.id), cvId: whole(v.comicvine_id), monitored: !!v.monitored, issues: whole(v.issue_count), downloaded: whole(v.issues_downloaded),
}))

/**
 * An issue counts once it is out (its ComicVine date is today or earlier) or has a file already. One without a date
 * counts only when the volume has no dates at all, so an announced issue does not hold the volume back.
 */
export function readVolume(x: any, today: string): Volume {
  const issues = list(x?.issues).map((i) => ({ date: typeof i?.date === 'string' && i.date ? i.date.slice(0, 10) : null, filed: list(i?.files).length > 0 }))
  const dated = issues.some((i) => i.date)
  const counted = issues.filter((i) => i.filed || (dated ? i.date !== null && i.date <= today : true))
  return { id: whole(x.id), monitored: !!x.monitored, have: counted.filter((i) => i.filed).length, total: counted.length }
}

/** The download queue in the shape manga's decisions take; Kapowarr gives no reason for a failure. */
export const readQueue = (x: unknown): Entry[] => list(x).map((e) => {
  if (typeof e?.status !== 'string') throw odd()
  return { id: whole(e.id), seriesId: e.volume_id ?? null, status: e.status, progress: Number(e.progress) || 0, error: '' }
})
