// What an account watched and listened to in a calendar year. Years are cut in the server's time zone (TZ),
// which is also the one Audiobookshelf dates its listening days in.
export type Play = { who: string; media_type: 'movie' | 'tv'; rating_key: number; watched_at: number; complete: number; seconds: number | null }
export type Progress = { mediaItemType?: string; isFinished?: boolean; finishedAt?: number | string | null; duration?: number; ebookProgress?: number | null }

const FIRST_YEAR = 2020

export function yearOf(param: unknown, now: Date): number {
  const year = typeof param === 'string' && /^\d{4}$/.test(param) ? Number(param) : 0
  return year >= FIRST_YEAR && year <= now.getFullYear() ? year : now.getFullYear()
}
export const previousYear = (year: number) => year > FIRST_YEAR ? year - 1 : null

/** Hours from every play; a film or show counts when it, or an episode of it, was watched to the end. */
export function watched(plays: Play[], year: number) {
  const from = new Date(year, 0, 1).getTime(), to = new Date(year + 1, 0, 1).getTime()
  const films = new Set<number>(), shows = new Set<number>()
  let seconds = 0, count = 0
  for (const p of plays) {
    if (p.watched_at < from || p.watched_at >= to) continue
    count++
    seconds += p.seconds ?? 0
    if (p.complete) (p.media_type === 'movie' ? films : shows).add(p.rating_key)
  }
  return { plays: count, seconds, films: films.size, shows: shows.size }
}

/** Audiobookshelf's days map: "YYYY-MM-DD" to seconds listened. */
export const listenedSeconds = (days: Record<string, number>, year: number) =>
  Object.entries(days).reduce((sum, [day, s]) => day.startsWith(`${year}-`) ? sum + (Number(s) || 0) : sum, 0)

/** Books marked finished in the year. Without a duration but with ebook progress it was read, not listened to. */
export const finishedBooks = (progress: Progress[], year: number) => progress.filter((p) =>
  p.mediaItemType === 'book' && p.isFinished && !!p.finishedAt && new Date(p.finishedAt).getFullYear() === year && (!!p.duration || !p.ebookProgress)).length

export const hours = (seconds: number) => Math.round(seconds / 360) / 10
