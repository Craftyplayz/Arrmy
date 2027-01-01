import { arr } from '../apps/arr.ts'
import { type CalendarEpisode, type CalendarMovie, type Entry, upcomingEntries } from './upcomingrules.ts'

type Upcoming = { entries: Entry[]; notes: string[] }
const KEPT = 10 * 60_000

// On globalThis because Next bundles the pages and the routes apart.
const globals = globalThis as { arrmyUpcoming?: { at: number; days: number; answer: Promise<Upcoming> } }
export const forgetUpcoming = () => { delete globals.arrmyUpcoming }

async function read(now: number, days: number): Promise<Upcoming> {
  const today = new Date(now), day = (offset: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset).toISOString()
  // a day more on each side: a release day is midnight UTC, and upcomingEntries cuts to the exact days
  const range = `/calendar?start=${day(-1)}&end=${day(days + 1)}&unmonitored=false`, notes: string[] = []
  const from = async <T>(app: 'radarr' | 'sonarr', path: string, missing: string): Promise<T[]> => {
    try {
      const answer = await arr(app, 5000).get<T[]>(path)
      if (!Array.isArray(answer)) throw new Error('not a list')
      return answer
    } catch (error) {
      console.error(`[upcoming] ${app}: ${(error as Error).message}`)
      notes.push(`${app === 'radarr' ? 'Radarr' : 'Sonarr'} is not answering, so ${missing} are missing here.`)
      return []
    }
  }
  const [movies, episodes] = await Promise.all([
    from<CalendarMovie>('radarr', range, 'movies'),
    from<CalendarEpisode>('sonarr', `${range}&includeSeries=true`, 'TV shows'),
  ])
  return { entries: upcomingEntries(movies, episodes, now, days), notes }
}

/** Kept for 10 minutes, a failed read too, so the calendar feed cannot be used to hammer the apps. */
export function upcoming(days = 30): Promise<Upcoming> {
  const now = Date.now(), kept = globals.arrmyUpcoming
  if (kept?.days === days && now - kept.at < KEPT) return kept.answer
  const answer = read(now, days)
  globals.arrmyUpcoming = { at: now, days, answer }
  return answer
}
