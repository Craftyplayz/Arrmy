// What the Dashboard makes of plays, without I/O. Days, hours and weekdays are cut in the server's time zone (TZ).
export type Kind = 'film' | 'show' | 'audiobook' | 'podcast' | 'book'
export type From = 'plex' | 'audiobookshelf' | 'kindle'

/** One stretch of watching, listening or reading. */
export type Play = {
  from: From
  who: string // the name the app knows the person by
  whoId?: string // the app's id of that person, where it has one
  kind: Kind
  key: string // the film, show, book or podcast within its app
  title: string
  by?: string | null // author
  narrators?: string[]
  genres?: string[]
  cover?: string | null
  at: number // when it started, ms
  seconds: number
  device?: string | null
  stream?: string | null
}

export const PERIODS = { '7': 'Last 7 days', '30': 'Last 30 days', '365': 'Last 365 days', all: 'All time' } as const
export type Period = keyof typeof PERIODS
export const periodOf = (param: unknown): Period => (typeof param === 'string' && Object.hasOwn(PERIODS, param) ? (param as Period) : '30')
export const daysOf = (period: Period): number | null => (period === 'all' ? null : Number(period))

const DAY = 24 * 60 * 60_000
const midnight = (at: number) => new Date(new Date(at).setHours(0, 0, 0, 0)).getTime()
/** The first moment of the period: midnight, so "7 days" is today and the six before it. All time: 0. */
export const since = (period: Period, now: number): number => {
  const days = daysOf(period)
  if (days === null) return 0
  const start = new Date(midnight(now))
  start.setDate(start.getDate() - (days - 1)) // by the calendar: a day the clocks change is not 24 hours
  return start.getTime()
}

export const activity = (kind: Kind) => (kind === 'film' || kind === 'show' ? 'watched' : kind === 'book' ? 'read' : 'listened')
const localDay = (at: number) => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

export type Top = { key: string; title: string; by: string | null; cover: string | null; plays: number; seconds: number; people: number }
/** The most played of a kind: films and shows by plays, the rest by time. */
export function top(plays: Play[], kind: Kind, limit = 5): Top[] {
  const found = new Map<string, Top & { who: Set<string>; at: number }>()
  for (const p of plays) {
    if (p.kind !== kind) continue
    // by name, not by the app's id: a title removed and added again gets a new id, and is still one title
    const name = `${p.from}|${p.title}|${p.by ?? ''}`.toLowerCase()
    const t = found.get(name) ?? { key: p.key, title: p.title, by: p.by ?? null, cover: null, plays: 0, seconds: 0, people: 0, who: new Set<string>(), at: -Infinity }
    t.plays++
    t.seconds += p.seconds
    t.who.add(`${p.from}:${p.whoId ?? p.who}`)
    // the newest play's id and cover: an older id may be of an entry that is gone, whose cover no longer loads
    if (p.at >= t.at) Object.assign(t, { at: p.at, key: p.key, cover: p.cover ?? t.cover })
    found.set(name, t)
  }
  const by = kind === 'film' || kind === 'show' ? 'plays' : 'seconds'
  return [...found.values()].map(({ who, at, ...t }) => ({ ...t, people: who.size }))
    .sort((a, b) => b[by] - a[by] || b.seconds - a.seconds || a.title.localeCompare(b.title)).slice(0, limit)
}

/** Seconds listened by author, narrator or genre, most first. */
export function named(plays: Play[], field: 'by' | 'narrators' | 'genres', limit = 5): [string, number][] {
  const sums = new Map<string, number>()
  for (const p of plays) {
    if (activity(p.kind) !== 'listened') continue
    for (const name of [p[field] ?? []].flat()) if (name) sums.set(name, (sums.get(name) ?? 0) + p.seconds)
  }
  return [...sums].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit)
}

export type DayFigures = { day: string; watched: number; listened: number; read: number }
/** Seconds a day for the last so many days, oldest first, a day without any included. */
export function perDay(plays: Play[], now: number, days = 30): DayFigures[] {
  const out = new Map<string, DayFigures>()
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(midnight(now))
    d.setDate(d.getDate() - i)
    out.set(localDay(d.getTime()), { day: localDay(d.getTime()), watched: 0, listened: 0, read: 0 })
  }
  for (const p of plays) {
    const figures = out.get(localDay(p.at))
    if (figures) figures[activity(p.kind)] += p.seconds
  }
  return [...out.values()]
}

/** Plays by the hour they started, 00 to 23. The Kindle reports whole days, so it is left out. */
export function perHour(plays: Play[]): number[] {
  const hours = Array<number>(24).fill(0)
  for (const p of plays) if (p.from !== 'kindle') hours[new Date(p.at).getHours()]!++
  return hours
}

/** Seconds by weekday, Monday first. */
export function perWeekday(plays: Play[]): number[] {
  const days = Array<number>(7).fill(0)
  for (const p of plays) days[(new Date(p.at).getDay() + 6) % 7]! += p.seconds
  return days
}

/** How many Plex plays each device or kind of stream had, most first. */
export function share(plays: Play[], field: 'device' | 'stream'): [string, number][] {
  const counts = new Map<string, number>()
  for (const p of plays) if (p.from === 'plex' && p[field]) counts.set(p[field]!, (counts.get(p[field]!) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
}

/** Tautulli's word for how Plex sent a play. */
export const streamName = (decision: string | null | undefined) =>
  decision === 'transcode' ? 'Transcode' : decision === 'copy' ? 'Direct stream' : decision === 'direct play' ? 'Direct play' : null

export type Person = { id: number; username: string; playsAs: string | null; absId: string | null; kindle: boolean }
export type PersonRow = {
  name: string; note: string | null // note: the app a name comes from when no account is known for it
  watched: number; plays: number; listened: number; read: number; requests: number
  last: number | null; lastTitle: string | null; devices: string[]
}

/**
 * One row for each account, then one for each name in Plex or Audiobookshelf that no account is linked to.
 * Never matched by the name alone: the same name in two apps can be two people.
 */
export function peopleRows(people: Person[], plays: Play[], requests: Record<string, number>): PersonRow[] {
  const row = (name: string, note: string | null = null): PersonRow => ({ name, note, watched: 0, plays: 0, listened: 0, read: 0, requests: 0, last: null, lastTitle: null, devices: [] })
  const rows = new Map<string, PersonRow>(people.map((p) => [`account:${p.id}`, { ...row(p.username), requests: requests[p.username] ?? 0 }]))
  const devices = new Map<PersonRow, Map<string, number>>()
  for (const p of plays) {
    const owner = people.find((a) => (p.from === 'plex' ? a.playsAs === p.who : p.from === 'audiobookshelf' ? a.absId !== null && a.absId === p.whoId : a.kindle))
    const key = owner ? `account:${owner.id}` : `${p.from}:${p.whoId ?? p.who}`
    const r = rows.get(key) ?? row(p.who, p.from === 'plex' ? 'Plex' : p.from === 'audiobookshelf' ? 'Audiobookshelf' : 'Kindle')
    rows.set(key, r)
    r[activity(p.kind)] += p.seconds
    if (p.from === 'plex') r.plays++
    if (p.from !== 'kindle' && (r.last === null || p.at > r.last)) { r.last = p.at; r.lastTitle = p.title }
    if (p.device) devices.set(r, (devices.get(r) ?? new Map()).set(p.device, (devices.get(r)?.get(p.device) ?? 0) + 1))
  }
  for (const [r, counts] of devices) r.devices = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([name]) => name)
  const total = (r: PersonRow) => r.watched + r.listened + r.read
  return [...rows.values()].sort((a, b) => total(b) - total(a) || b.requests - a.requests || a.name.localeCompare(b.name))
}

/** "21 h", "48 min", "None". */
export const hours = (seconds: number) => (seconds < 60 ? 'None' : seconds < 3600 ? `${Math.round(seconds / 60)} min` : `${Math.round(seconds / 3600).toLocaleString('en-GB')} h`)
/** "1 h 12 min", "31 min". */
export const clock = (seconds: number) => {
  const minutes = Math.max(0, Math.round(seconds / 60))
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}
/** "2.1 MB/s": bytes a second, in the units qBittorrent shows (1 MB = 1,048,576 bytes). */
export const speed = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB/s` : `${Math.round(bytes / 1024)} kB/s`)
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`

/** The only pictures /api/dashboard/img fetches: the id must look like one its app gives out, so no other address can be asked for. */
const PICTURES = {
  plex: /^\/library\/metadata\/\d{1,12}\/(thumb|art)\/\d{1,12}$/,
  abs: /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/,
  kavita: /^\d{1,9}$/,
  nook: /^[0-9a-f]{12}$/,
} as const
export type PictureFrom = keyof typeof PICTURES
export const pictureAsked = (from: unknown, id: unknown): { from: PictureFrom; id: string } | null =>
  typeof from === 'string' && Object.hasOwn(PICTURES, from) && typeof id === 'string' && PICTURES[from as PictureFrom].test(id) ? { from: from as PictureFrom, id } : null
