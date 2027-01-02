// What the pages show, without I/O. Client components import this, so only types come from lib.
import type { RequestRow } from '../../lib/requests/actions.ts'
import type { BookMedia, LogStep, MediaType, RequestStatus, Scope } from '../../lib/requests/rules.ts'

export const MEDIA_TYPES: Record<MediaType, string> = { movie: 'Movie', tv: 'TV', audiobook: 'Audiobook', ebook: 'Ebook', podcast: 'Podcast', music: 'Music', manga: 'Manga', comic: 'Comic' }
export const STATUS: Record<RequestStatus, string> = { requested: 'Requested', downloading: 'Downloading', available: 'Available' }

export const searchType = (value: unknown): MediaType | 'all' => (isMediaType(value) ? value : 'all')
const isMediaType = (value: unknown): value is MediaType => typeof value === 'string' && Object.hasOwn(MEDIA_TYPES, value)
export const isBookType = (value: unknown): value is BookMedia => value === 'audiobook' || value === 'ebook'
/** What a page or form asks for; anything but a series or author is one title. */
export const scopeOf = (value: unknown): Scope => (value === 'series' || value === 'author' ? value : 'title')

/** The id a title goes by in its source. */
export const titleId = (t: { mediaType: MediaType; tmdbId: number | null; tvdbId: number | null; workId?: number; mbid?: string }) =>
  (t.mediaType === 'movie' ? t.tmdbId : t.mediaType === 'tv' ? t.tvdbId : t.mediaType === 'music' ? t.mbid : t.workId)!

/** A MusicBrainz id, or null. */
export const mbidOf = (value: unknown) => (typeof value === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value) ? value : null)

/** A positive whole number written plainly, or null. */
export function positiveId(value: unknown): number | null {
  const n = typeof value === 'string' && /^[1-9]\d*$/.test(value) ? Number(value) : NaN
  return Number.isSafeInteger(n) ? n : null
}

/** The request form as createRequest takes it, or null when a browser sent something else. */
export function requestInput(form: FormData) {
  const mediaType = form.get('mediaType'), id = positiveId(form.get('id'))
  if (mediaType === 'music') {
    const mbid = mbidOf(form.get('id')), albums = form.getAll('album').map(mbidOf)
    return mbid && albums.length <= 200 && !albums.includes(null) ? { mediaType, mbid, albums: albums as string[] } as const : null
  }
  if (id === null) return null
  if (mediaType === 'movie') return { mediaType, tmdbId: id } as const
  // a ComicVine id has 9 digits at most
  if (mediaType === 'comic') return id < 1e9 ? { mediaType, id } as const : null
  if (mediaType === 'podcast' || mediaType === 'manga') {
    // a MangaUpdates id has 15 digits at most
    if (mediaType === 'manga' && id >= 1e15) return null
    const term = form.get('term')
    return typeof term === 'string' && term.length <= 200 ? { mediaType, id, term } as const : null
  }
  if (isBookType(mediaType)) {
    const scope = scopeOf(form.get('scope')), books = form.getAll('book').map(positiveId)
    if (books.includes(null)) return null
    // "narrator-<workId>"; empty is any narrator
    const narrators: Record<number, string> = {}
    for (const [name, value] of form) {
      const book = positiveId(/^narrator-(.+)$/.exec(name)?.[1])
      if (book === null || !value) continue
      if (typeof value !== 'string' || value.length > 100) return null
      narrators[book] = value
    }
    return { mediaType, scope, id, ...(scope !== 'title' && { books: books as number[] }), ...(Object.keys(narrators).length > 0 && { narrators }) }
  }
  if (mediaType !== 'tv') return null
  const seasons = form.getAll('season')
  if (!seasons.every((s) => typeof s === 'string' && /^\d{1,4}$/.test(s))) return null
  // follow: every season, and the ones that come out later
  return { mediaType, tvdbId: id, seasons: seasons.map(Number), ...(form.get('follow') === 'yes' && { follow: true }) } as const
}

/** A show's seasons split into those already requested and those that can still be. Specials start unticked. */
export function seasonChoices(all: number[], requested: number[] | null) {
  const had = new Set(requested)
  return { requested: requested ?? [], open: all.filter((s) => !had.has(s)).map((season) => ({ season, ticked: season > 0 })) }
}

export const seasonName = (season: number) => (season === 0 ? 'Specials' : `Season ${season}`)

export const STUCK_FOR_REQUESTER = 'This Request is Stuck. Please notify the Admin.'

/** What anyone signed in may see of a Request. Built field by field, so nothing new can slip through. Why it is Stuck is the Admin's alone. */
export const safeRequest = (r: RequestRow): RequestRow => ({
  id: r.id, mediaType: r.mediaType, title: r.title, year: r.year, poster: r.poster, seasons: r.seasons, follows: r.follows, author: r.author, narrator: r.narrator, books: r.books, albums: r.albums, status: r.status, percent: r.percent, left: r.left,
  chapters: r.chapters, requestedBy: r.requestedBy, requestedAt: r.requestedAt, availableAt: r.availableAt, stuckReason: r.stuckReason && STUCK_FOR_REQUESTER, waiting: r.waiting,
})

/** safeRequest, with the reason a Request is Stuck put back for the Admin. */
export const requestFor = (admin: boolean) => (r: RequestRow): RequestRow => (admin ? { ...safeRequest(r), stuckReason: r.stuckReason } : safeRequest(r))

export const titleLine = (r: Pick<RequestRow, 'mediaType' | 'seasons' | 'author' | 'narrator' | 'books' | 'albums' | 'chapters'>) =>
  MEDIA_TYPES[r.mediaType] + (r.seasons ? `, ${r.seasons.length === 1 ? 'Season' : 'Seasons'} ${r.seasons.join(', ')}` : '')
  + (r.author ? `, ${r.author}` : '') + (r.narrator ? `, read by ${r.narrator}` : '') + (r.books ? `, ${r.books.available} of ${r.books.total} books Available` : '')
  + (r.albums ? `, ${r.albums.available} of ${r.albums.total} ${r.albums.total === 1 ? 'album' : 'albums'} Available` : '')
  + (r.chapters ? `, ${r.chapters.available} of ${r.chapters.total} ${r.mediaType === 'comic' ? 'issues' : 'chapters'}` : '')

// --- The four stages a Requester follows

export type Stage = { name: string; state: 'done' | 'current' | 'later'; at: string | null; percent: number | null }

/** Requested, Found, Downloading, Available, from the Request and when its steps began. Retries stay inside the stage they belong to. */
export function tracker(r: Pick<RequestRow, 'status' | 'percent' | 'requestedAt' | 'availableAt'> & { mediaType?: MediaType }, steps: Pick<LogStep, 'kind' | 'startedAt'>[]): Stage[] {
  const first = (...kinds: string[]) => steps.find((s) => kinds.includes(s.kind))?.startedAt ?? null
  // a podcast's second stage is the subscription, and its episodes are on the way from then on
  const podcast = r.mediaType === 'podcast'
  const found = first('grab', 'download', 'import', 'subscribed'), downloading = first('download', 'import', 'subscribed')
  const reached = r.status === 'available' ? 4 : r.status === 'downloading' || downloading ? 2 : found ? 1 : 0
  const stages: [string, string | null, number | null][] = [
    ['Requested', r.requestedAt, null], [podcast ? 'Subscribed' : 'Found', found, null], ['Downloading', downloading, r.percent], ['Available', r.availableAt, null],
  ]
  return stages.map(([name, at, percent], i) => ({ name, state: i < reached ? 'done' : i === reached ? 'current' : 'later', at: i <= reached ? at : null, percent }))
}

const day = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium' })
export const whenDay = (iso: string) => day.format(new Date(iso))
/** "CraftyPlayz: 12 episodes, last on 3 Jan 2027" */
export const watcherLine = (w: { who: string; last: number; episodes: number; complete: number }, mediaType: MediaType) => {
  const what = mediaType === 'tv' ? `${w.episodes} episode${w.episodes === 1 ? '' : 's'}, ` : ''
  return `${w.who}: ${what}last on ${day.format(w.last)}${mediaType === 'movie' && !w.complete ? ', not finished' : ''}`
}

const format = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
export const when = (iso: string) => format.format(new Date(iso))
const short = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
export const whenShort = (iso: string) => short.format(new Date(iso))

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
  downloaded: 'Downloaded', totalMs: 'From Request to playable', tries: 'Import tries', appSays: 'The app says', scans: 'Library scans',
  files: 'Files', seasons: 'Seasons', books: 'Books', by: 'Picked by',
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
    `${r.title}${r.year ? ` (${r.year})` : ''}, ${MEDIA_TYPES[r.mediaType]}${r.seasons ? `, seasons ${r.seasons.join(', ')}` : ''}${r.author ? `, by ${r.author}` : ''}${r.narrator ? `, read by ${r.narrator}` : ''}`,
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
