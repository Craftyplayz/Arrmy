// What is coming out, decided without I/O: from Radarr's and Sonarr's calendars to a list and an iCalendar text.

export type CalendarMovie = { title?: string; tmdbId?: number; digitalRelease?: string; physicalRelease?: string }
export type CalendarEpisode = { airDateUtc?: string; seasonNumber: number; episodeNumber: number; title?: string; series?: { title?: string; tvdbId?: number } }
export type Entry = { day: string; at: number; title: string; detail: string; mediaType: 'movie' | 'tv'; externalId: number }

const two = (n: number) => String(n).padStart(2, '0')
/** The day in the server's time zone, as YYYY-MM-DD. */
export const dayOf = (at: number) => { const d = new Date(at); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}` }

function episodesText(episodes: CalendarEpisode[]): string {
  const seasons = [...new Set(episodes.map((e) => e.seasonNumber))].sort((a, b) => a - b)
  return seasons.map((season) => {
    const numbers = [...new Set(episodes.filter((e) => e.seasonNumber === season).map((e) => e.episodeNumber))].sort((a, b) => a - b)
    const first = numbers[0]!, last = numbers.at(-1)!
    const which = numbers.length === 1 ? `episode ${first}`
      : numbers.length > 2 && last - first === numbers.length - 1 ? `episodes ${first} to ${last}`
        : `episodes ${numbers.slice(0, -1).join(', ')} and ${last}`
    return `${season ? `Season ${season}` : 'Specials'}, ${which}`
  }).join('; ') + (episodes.length === 1 && episodes[0]!.title ? `: ${episodes[0]!.title}` : '')
}

/** One entry per movie and per show and day, from today until days later, sorted by time. */
export function upcomingEntries(movies: CalendarMovie[], episodes: CalendarEpisode[], now: number, days: number): Entry[] {
  const today = new Date(now), from = dayOf(now), until = dayOf(new Date(today.getFullYear(), today.getMonth(), today.getDate() + days).getTime())
  const inside = (day: string) => day >= from && day < until
  const entries: Entry[] = []
  for (const movie of movies) {
    // the day it can be downloaded, which the cinema day is not; a release day is a date, so it is not moved between time zones
    const [first] = ([[movie.digitalRelease, 'Digital release'], [movie.physicalRelease, 'Disc release']] as const)
      .flatMap(([date, detail]) => (date && inside(date.slice(0, 10)) ? [{ day: date.slice(0, 10), detail }] : []))
      .sort((a, b) => a.day.localeCompare(b.day))
    if (first && movie.title && movie.tmdbId) entries.push({ ...first, at: Date.parse(first.day), title: movie.title, mediaType: 'movie', externalId: movie.tmdbId })
  }
  const shows = new Map<string, { entry: Omit<Entry, 'detail'>; episodes: CalendarEpisode[] }>()
  for (const episode of episodes) {
    const at = Date.parse(episode.airDateUtc ?? ''), { title, tvdbId } = episode.series ?? {}
    if (!title || !tvdbId || Number.isNaN(at) || !inside(dayOf(at))) continue
    const day = dayOf(at), key = `${tvdbId} ${day}`
    const show = shows.get(key) ?? { entry: { day, at, title, mediaType: 'tv', externalId: tvdbId }, episodes: [] }
    show.entry.at = Math.min(show.entry.at, at)
    show.episodes.push(episode)
    shows.set(key, show)
  }
  for (const show of shows.values()) entries.push({ ...show.entry, detail: episodesText(show.episodes) })
  return entries.sort((a, b) => a.day.localeCompare(b.day) || a.at - b.at || a.title.localeCompare(b.title))
}

// titles come from TMDB and TVDB: nothing in one may end a line or a property
const escape = (text: string) => text.replace(/[\\;,]/g, '\\$&').replace(/\r\n|[\r\n\u2028\u2029]/g, '\\n').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '')

/** Lines of at most 75 octets (RFC 5545 3.1), never cut inside a character. */
function fold(line: string): string {
  let out = '', octets = 0
  for (const char of line) {
    const size = Buffer.byteLength(char)
    if (octets + size > 75) { out += '\r\n '; octets = 1 }
    out += char
    octets += size
  }
  return out
}

export function toIcs(entries: Entry[], now: number): string {
  const stamp = new Date(now).toISOString().replace(/[-:]|\.\d+/g, '')
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Arrmy//Upcoming//EN', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Arrmy',
    ...entries.flatMap((e) => [
      'BEGIN:VEVENT', `UID:${e.mediaType}-${e.externalId}-${e.day}@arrmy`, `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${e.day.replaceAll('-', '')}`, `SUMMARY:${escape(`${e.title} - ${e.detail}`)}`, 'END:VEVENT',
    ]),
    'END:VCALENDAR',
  ].map(fold).join('\r\n') + '\r\n'
}
