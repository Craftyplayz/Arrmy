// What the pages show, without I/O. Client components import this, so only types come from lib.
import type { RequestRow } from '../../lib/requests/actions.ts'
import type { LogStep, MediaType, RequestStatus } from '../../lib/requests/rules.ts'

export const MEDIA_TYPES: Record<MediaType, string> = { movie: 'Movie', tv: 'TV' }
export const STATUS: Record<RequestStatus, string> = { requested: 'Requested', downloading: 'Downloading', available: 'Available' }

export const searchType = (value: unknown): MediaType | 'all' => (value === 'movie' || value === 'tv' ? value : 'all')

/** A positive whole number written plainly, or null. */
export function positiveId(value: unknown): number | null {
  const n = typeof value === 'string' && /^[1-9]\d*$/.test(value) ? Number(value) : NaN
  return Number.isSafeInteger(n) ? n : null
}

/** The request form as createRequest takes it, or null when a browser sent something else. */
export function requestInput(form: FormData) {
  const mediaType = form.get('mediaType'), id = positiveId(form.get('id'))
  if (id === null) return null
  if (mediaType === 'movie') return { mediaType, tmdbId: id } as const
  if (mediaType !== 'tv') return null
  const seasons = form.getAll('season')
  if (!seasons.every((s) => typeof s === 'string' && /^\d{1,4}$/.test(s))) return null
  return { mediaType, tvdbId: id, seasons: seasons.map(Number) } as const
}

/** A show's seasons split into those already requested and those that can still be. Specials start unticked. */
export function seasonChoices(all: number[], requested: number[] | null) {
  const had = new Set(requested)
  return { requested: requested ?? [], open: all.filter((s) => !had.has(s)).map((season) => ({ season, ticked: season > 0 })) }
}

export const seasonName = (season: number) => (season === 0 ? 'Specials' : `Season ${season}`)

/** What anyone signed in may see of a Request. Built field by field, so nothing new can slip through. */
export const safeRequest = (r: RequestRow): RequestRow => ({
  id: r.id, mediaType: r.mediaType, title: r.title, year: r.year, poster: r.poster, seasons: r.seasons, status: r.status, percent: r.percent,
  requestedBy: r.requestedBy, requestedAt: r.requestedAt, availableAt: r.availableAt, stuckReason: r.stuckReason,
})

const format = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
export const when = (iso: string) => format.format(new Date(iso))

export function duration(ms: number): string {
  const seconds = Math.round(ms / 1000)
  if (seconds < 1) return 'under 1 s'
  const parts = [[Math.floor(seconds / 86400), 'd'], [Math.floor(seconds / 3600) % 24, 'h'], [Math.floor(seconds / 60) % 60, 'min'], [seconds % 60, 's']] as const
  const first = parts.findIndex(([n]) => n)
  return parts.slice(first, first + 2).filter(([n]) => n).map(([n, unit]) => `${n} ${unit}`).join(' ')
}

export function size(bytes: number): string {
  const units = ['B', 'kB', 'MB', 'GB', 'TB']
  const i = Math.min(Math.max(Math.floor(Math.log10(Math.max(bytes, 1)) / 3), 0), units.length - 1)
  return `${Number((bytes / 1000 ** i).toFixed(1))} ${units[i]}`
}

// --- The Admin's view of a log step's detail

export type Found = {
  name: string; indexer: string; size: number; quality: string; languages: string[]; seeders: number | null; turnedDown: string[]
}
export type Sample = { at: number; speed: number; seeders: number; peers: number }

const NAMES: Record<string, string> = {
  release: 'Release', indexer: 'Indexer', size: 'Size', quality: 'Quality', found: 'Releases found', acceptable: 'Acceptable', failed: 'Failed',
  reason: 'Reason', note: 'Note', blocklisted: 'Blocklisted', averageSpeed: 'Average speed', bestSeeders: 'Most seeders', bestPeers: 'Most peers',
  downloaded: 'Downloaded', totalMs: 'From Request to playable', tries: 'Import tries', appSays: 'The app says', scans: 'Plex scans',
  files: 'Files', seasons: 'Seasons', by: 'Picked by',
}

function value(key: string, v: unknown): string {
  if (typeof v === 'number' && (key === 'size' || key === 'downloaded')) return size(v)
  if (typeof v === 'number' && key === 'averageSpeed') return `${size(v)}/s`
  if (typeof v === 'number' && key === 'totalMs') return duration(v)
  if (typeof v === 'boolean') return v ? 'Yes' : 'No'
  if (Array.isArray(v)) return v.map((x) => value('', x)).join('; ')
  if (v && typeof v === 'object') return Object.entries(v).map(([k, x]) => `${NAMES[k] ?? k} ${value(k, x)}`).join(', ')
  return String(v)
}

/** Every detail but the release list and the speed samples, which get their own tables. */
export const facts = (detail: Record<string, unknown> = {}): [string, string][] =>
  Object.entries(detail).filter(([k, v]) => k !== 'releases' && k !== 'samples' && v !== null && v !== '')
    .map(([k, v]) => [NAMES[k] ?? k, value(k, v)])

/** The Request Log as plain text, for Copy log. */
export function logText(r: RequestRow, steps: LogStep[]): string {
  const lines = [
    `${r.title}${r.year ? ` (${r.year})` : ''}, ${MEDIA_TYPES[r.mediaType]}${r.seasons ? `, seasons ${r.seasons.join(', ')}` : ''}`,
    `Requested by ${r.requestedBy} at ${r.requestedAt}. Status: ${STATUS[r.status]}${r.percent === null ? '' : ` ${r.percent}%`}`,
    ...(r.availableAt ? [`Available at ${r.availableAt}`] : []),
    ...(r.stuckReason ? [r.stuckReason] : []),
  ]
  for (const step of steps) {
    lines.push('', `${step.startedAt}  ${step.label}`,
      `  ${step.endedAt ? `ended ${step.endedAt}, took ${duration(step.durationMs ?? 0)}` : 'still going'}`,
      ...facts(step.detail).map(([name, text]) => `  ${name}: ${text}`))
    for (const f of (step.detail?.releases ?? []) as Found[]) {
      lines.push(`  - ${f.name} | ${f.indexer} | ${size(f.size)} | ${f.quality} | ${f.languages.join(', ')} | ${f.seeders ?? '?'} seeders | ${f.turnedDown.join('; ') || 'acceptable'}`)
    }
    for (const s of (step.detail?.samples ?? []) as Sample[]) {
      lines.push(`  ${new Date(s.at).toISOString()}  ${size(s.speed)}/s, ${s.seeders} seeders, ${s.peers} peers`)
    }
  }
  return lines.join('\n')
}
