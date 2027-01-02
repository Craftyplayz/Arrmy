// Every decision about a Request, without I/O.
import { plain, words } from './bookrules.ts'

export type MediaType = 'movie' | 'tv' | 'audiobook' | 'ebook' | 'podcast' | 'music' | 'manga' | 'comic'
/** Filled through LazyLibrarian; movies, TV and music through Radarr, Sonarr and Lidarr. */
export type BookMedia = 'audiobook' | 'ebook'
export const isBook = (type: unknown): type is BookMedia => type === 'audiobook' || type === 'ebook'
/** What a book Request asks for: one book, a series, or everything by an author. */
export type Scope = 'title' | 'series' | 'author'
export type RequestStatus = 'requested' | 'downloading' | 'available'

/**
 * Search results of every source as one list, the likeliest first: how much of the title was typed, less 0.03 for each place down its source's own list,
 * plus up to 1 for TMDB's popularity, which is long-tailed: 3 counts 0.24, 30 counts 0.6, 300 and over counts 1.
 * A match by the author's name alone counts as 0.3. What holds not every typed word comes last. lists: one per source, the likelier source first.
 */
export function ranked<T extends { title: string; author?: string | null; popularity?: number }>(term: string, lists: T[][]): T[] {
  const typed = plain(term)
  const holds = (text: string) => typed.split(' ').every((w) => ` ${words(text)}`.includes(` ${w}`))
  const score = (t: T, place: number) => {
    const close = holds(t.title) ? Math.min(1, typed.length / plain(t.title).length) : holds(`${t.title} ${t.author ?? ''}`) ? 0.3 : null
    return (close ?? -10) - 0.03 * place + Math.min(1, Math.log10(1 + (t.popularity ?? 0)) / 2.5)
  }
  const all = Array.from({ length: Math.max(0, ...lists.map((l) => l.length)) }, (_, place) => lists.flatMap((l) => (l[place] ? [{ t: l[place], score: score(l[place], place) }] : []))).flat()
  return all.sort((a, b) => b.score - a.score).map((x) => x.t)
}

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

export const NO_METADATA_LIMIT = 5 * MINUTE
export const NO_PROGRESS_LIMIT = 15 * MINUTE
/** Without progress for this long, a download is on the Stuck list. */
export const STALLED_AFTER = 2 * MINUTE
/** The most one reading adds to the time without progress: what happened while Arrmy or qBittorrent was down is unknown. */
export const LONGEST_STEP = MINUTE
/** Waits after 1, 2, 3 and more searches in a row that found nothing acceptable. */
export const SEARCH_BACKOFF = [15 * MINUTE, HOUR, 6 * HOUR, DAY]
/** Waits after 1, 2, 3 and more searches in a row that failed. */
export const ERROR_BACKOFF = [MINUTE, 5 * MINUTE, 15 * MINUTE, HOUR]
export const MAX_FAILED_SEARCHES = 5
export const IMPORT_WAIT = 10 * MINUTE
export const MAX_IMPORT_TRIES = 3
export const PLEX_WAIT = 10 * MINUTE
export const MAX_PLEX_TRIES = 3
/** How long a grab may go without a trace in the app's history before it counts as never made. */
export const GRAB_TIMEOUT = 2 * MINUTE
/** How long a download may be in neither qBittorrent nor the app before it counts as removed by hand. */
export const GONE_AFTER = 2 * MINUTE
/** How long to wait for a dead torrent to show in the app's queue, so the app can blocklist it. */
export const QUEUE_WAIT = 90 * SECOND
/** A release that could not be fetched may be tried again after this. */
export const REFUSED_FOR = DAY
/** In one search, give up after this many releases could not be fetched. */
export const MAX_REFUSALS = 5

export const CATEGORY: Record<MediaType, string> = { movie: 'movies', tv: 'tv', audiobook: 'books', ebook: 'books', podcast: '', music: 'music', manga: 'manga', comic: 'comics' }

/** The wait after the nth in a row (from 1). */
export const backoff = (waits: number[], n: number) => waits[Math.min(Math.max(n, 1), waits.length) - 1]

/** Whether this many empty searches in a row are the whole backoff, the search after its last wait included. */
export const backoffRanOut = (emptySearches: number) => emptySearches > SEARCH_BACKOFF.length

// --- Releases

export type Release = {
  guid: string; indexerId: number; title: string; indexer: string; size: number; quality: string
  languages: string[]; seeders: number | null; peers: number | null; protocol: string; infoHash: string | null
  /** The episode or album ids it brings; for a movie its id. The app's own. */
  items: number[]
  acceptable: boolean
  /** Why it was turned down, by the app or because it was tried already. */
  reasons: string[]
}
export type Tried = { state: string; guid: string | null; hash: string | null; title: string; indexer: string | null; reason: string | null; ended_at: number | null }

const sameRelease = (release: Release, tried: Tried) =>
  release.guid === tried.guid ||
  (!!release.infoHash && release.infoHash.toUpperCase() === tried.hash) ||
  (release.title === tried.title && release.indexer === tried.indexer)

/** Turns down releases that were tried already, whatever the app says of them. */
export function markTried<T extends Release>(releases: T[], tried: Tried[], now: number): T[] {
  const spent = tried.filter((t) => t.state === 'dead' || (t.state === 'refused' && now - (t.ended_at ?? 0) < REFUSED_FOR))
  return releases.map((release) => {
    const before = spent.find((t) => sameRelease(release, t))
    return before ? { ...release, acceptable: false, reasons: [`Tried already: ${before.reason ?? 'it did not work'}`, ...release.reasons] } : release
  })
}

/** The app's own first choice that brings something still needed and nothing already grabbed. */
export const pickRelease = (releases: Release[], needed: Set<number>, grabbed: Set<number>): Release | undefined =>
  releases.find((r) => r.acceptable && r.items.some((i) => needed.has(i)) && !r.items.some((i) => grabbed.has(i)))

/** The commonest reasons for turning releases down, each release counted by its first. */
export function commonestReasons(releases: Release[], top = 3): string {
  const counts = new Map<string, number>()
  for (const { reasons: [first] } of releases) if (first) counts.set(first, (counts.get(first) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, top).map(([reason, n]) => `${reason} (${n})`).join('; ')
}

// --- What a Request still needs

export type Item = { id: number; season: number | null; number: number | null; aired: boolean; airsOn: string | null; hasFile: boolean; fileId: number | null }
export type Phase = 'unreleased' | 'missing' | 'covered' | 'imported'

/** Specials of a show are often never released, so once a search came up empty they don't hold up the rest. */
export const isSpecial = (i: Item) => i.season === 0

/** covered: what current downloads bring. A show is imported when every aired episode is in, specials only until a search came up empty. */
export function phaseOf(items: Item[], covered: Set<number>, emptySearches = 0): { phase: Phase; uncovered: Item[]; releasesOn: string | null } {
  const wanted = items.filter((i) => i.aired || i.hasFile)
  const missing = wanted.filter((i) => !i.hasFile)
  const uncovered = missing.filter((i) => !covered.has(i.id))
  if (!wanted.length) {
    // something can still be downloading: the Admin may have picked a release early
    if (items.some((i) => covered.has(i.id))) return { phase: 'covered', uncovered, releasesOn: null }
    return { phase: 'unreleased', uncovered, releasesOn: items.flatMap((i) => i.airsOn ?? []).sort()[0] ?? null }
  }
  if (emptySearches && missing.length && missing.every((i) => isSpecial(i) && !covered.has(i.id)) && !wanted.every(isSpecial)) {
    return { phase: 'imported', uncovered, releasesOn: null }
  }
  return { phase: !missing.length ? 'imported' : uncovered.length ? 'missing' : 'covered', uncovered, releasesOn: null }
}

/** Whether a file is too far from the film's length (both in minutes) to be that film: fakes carry the names of films in cinemas. Other cuts differ by less than a fifth. */
export const wrongLength = (film: number, file: number) => film > 0 && file > 0 && Math.abs(file - film) > film / 5

/** The regular seasons with an episode out that a Request lacks. One that is only announced waits: there is nothing to search for yet. */
export const newSeasons = (episodes: { seasonNumber: number; airDateUtc?: string }[], had: number[], now: number): number[] =>
  [...new Set(episodes.filter((e) => e.airDateUtc && Date.parse(e.airDateUtc) <= now).map((e) => e.seasonNumber))]
    .filter((s) => s > 0 && !had.includes(s)).sort((a, b) => a - b)

/**
 * Whether someone watched to the end of the newest requested season: its last listed episode has aired and was finished.
 * Specials never count. A season still airing, or only announced, is not finished, and no earlier season stands in for it.
 */
export function finishedNewest(plays: { season: number | null; episode: number | null; complete: number }[], seasons: number[],
  episodes: { seasonNumber: number; episodeNumber: number; airDateUtc?: string }[], now: number): boolean {
  const newest = Math.max(0, ...seasons)
  if (!newest) return false
  const last = episodes.filter((e) => e.seasonNumber === newest).sort((a, b) => b.episodeNumber - a.episodeNumber)[0]
  return !!last?.airDateUtc && Date.parse(last.airDateUtc) <= now && plays.some((p) => !!p.complete && p.season === newest && p.episode === last.episodeNumber)
}

// --- Torrents

/** What qBittorrent's /torrents/info says of one torrent. */
export type Torrent = {
  hash: string; state: string; category: string; progress: number; downloaded: number; size: number; dlspeed: number
  num_seeds: number; num_leechs: number; has_metadata?: boolean; name?: string; content_path?: string; save_path?: string
  /** Seconds; 8640000 when qBittorrent has no estimate. */
  eta?: number
}
type Watched = { seen_at: number | null; has_metadata: number; bytes: number; idle_ms: number }

export const hasMetadata = (t: Torrent) => t.has_metadata ?? !/metaDL/i.test(t.state)

// A paused, queued or checking torrent is not trying, so it cannot be dead. error and missingFiles are failures.
const TRYING = ['downloading', 'stalledDL', 'metaDL', 'forcedDL', 'forcedMetaDL', 'error', 'missingFiles']
export const isTrying = (t: Torrent, category: string) => t.category === category && t.progress < 1 && TRYING.includes(t.state)

/** Whether the other downloads use up qBittorrent's download limit: from 80% of it, since the speed is never exactly the limit. */
export const limitReached = (t: { dl_info_speed?: number; dl_rate_limit?: number }) => !!t.dl_rate_limit && (t.dl_info_speed ?? 0) >= 0.8 * t.dl_rate_limit

/**
 * The time without progress after this reading. Only time that was watched, connected and trying counts.
 * starved: the others use up the download limit. Then it is only waiting its turn, even with nobody connected: The Marvels sat at
 * 0 seeders for hours and ran at the full limit once the rest were paused. So the clock starts over, and a dead one is found later.
 */
export function watch(before: Watched, t: Torrent, category: string, connected: boolean, now: number, starved = false): { idleMs: number; moved: boolean } {
  const moved = hasMetadata(t) && (!before.has_metadata || t.downloaded !== before.bytes)
  if (moved || starved) return { idleMs: 0, moved }
  const counts = connected && isTrying(t, category) && before.seen_at !== null
  return { idleMs: before.idle_ms + (counts ? Math.max(0, Math.min(now - before.seen_at!, LONGEST_STEP)) : 0), moved }
}

/** Why the torrent is dead, or undefined. */
export function deadReason(t: Torrent, category: string, idleMs: number): string | undefined {
  if (!isTrying(t, category)) return
  if (!hasMetadata(t)) return idleMs >= NO_METADATA_LIMIT ? 'It never started: no file list after 5 minutes' : undefined
  if (idleMs >= NO_PROGRESS_LIMIT) return `It stopped at ${percentText(t.progress)}: no progress for 15 minutes`
}

const percentText = (progress: number) => `${Math.floor(progress * 100)}%`

// --- Status

export type DownloadFacts = {
  state: string; size: number; progress: number; has_metadata: number; torrent_state: string | null; idle_ms: number
  moved_at: number | null; seeders: number; finished_at: number | null; grabbed_at: number; protocol: string
  eta?: number | null
}

export const statusOf = (availableAt: number | null, downloads: DownloadFacts[]): RequestStatus =>
  availableAt !== null ? 'available' : downloads.some((d) => d.state === 'active') ? 'downloading' : 'requested'

/** By size, over this Request's downloads since it was last asked for; null when nothing is downloading. */
export function percentOf(downloads: DownloadFacts[], askedAt: number): number | null {
  if (!downloads.some((d) => d.state === 'active')) return null
  const counted = downloads.filter((d) => d.state === 'active' || (d.state === 'imported' && d.grabbed_at >= askedAt))
  const total = counted.reduce((sum, d) => sum + Math.max(d.size, 1), 0)
  return Math.floor((100 * counted.reduce((sum, d) => sum + Math.max(d.size, 1) * (d.state === 'imported' ? 1 : d.progress), 0)) / total)
}

const NO_ETA = 8_640_000 // qBittorrent's "no estimate"

/**
 * Seconds until the last of a Request's downloads is in: they run side by side, so the longest. null when any of them
 * has no estimate, since then nobody knows. It is qBittorrent's own figure, so it follows whatever speed limit is set.
 */
export function secondsLeft(downloads: DownloadFacts[]): number | null {
  const active = downloads.filter((d) => d.state === 'active' && d.finished_at === null)
  if (!active.length || active.some((d) => d.eta == null || d.eta < 0 || d.eta >= NO_ETA)) return null
  return Math.max(...active.map((d) => d.eta!))
}

export function leftText(seconds: number | null): string | null {
  if (seconds === null) return null
  const minutes = Math.round(seconds / 60), hours = Math.round(seconds / 3600)
  const about = minutes < 2 ? 'a minute' : minutes < 90 ? `${minutes} minutes` : hours < 36 ? `${hours} hours` : `${Math.round(hours / 24)} days`
  return `About ${about} left`
}

/** Whether to ask the app again to import a finished download, or to give up. */
export function importStep(d: { finished_at: number | null; import_tries: number; import_tried_at: number | null }, blocked: boolean, now: number): 'wait' | 'retry' | 'give up' {
  if (d.finished_at === null) return 'wait'
  if (!(blocked && !d.import_tries) && now - (d.import_tried_at ?? d.finished_at) < IMPORT_WAIT) return 'wait'
  return d.import_tries < MAX_IMPORT_TRIES ? 'retry' : 'give up'
}

export function agoText(ms: number): string {
  const [n, unit] = ms < HOUR ? [ms / MINUTE, 'minute'] : ms < DAY ? [ms / HOUR, 'hour'] : [ms / DAY, 'day']
  const whole = Math.floor(n as number)
  return whole < 1 ? 'just now' : `${whole} ${unit}${whole === 1 ? '' : 's'} ago`
}

export type RequestFacts = {
  available_at: number | null; phase: string; releases_on: string | null; searched_at: number | null
  empty_searches: number; failed_searches: number; next_search_at: number | null; search_note: string | null
}

/** Why the Request is not moving, in plain words, or null when it moves. detailed adds what only the Admin sees. */
export function stuckReason(r: RequestFacts, downloads: DownloadFacts[], problem: { summary: string; status: string } | undefined, now: number, detailed: boolean, shownIn = 'Plex'): string | null {
  if (r.available_at !== null) return null
  const active = downloads.filter((d) => d.state === 'active')
  const reasons = active.map((d) => downloadReason(d, now))
  if (reasons.includes(null)) return null
  if (problem) {
    const who = problem.status === 'needs-admin' ? 'Needs the Admin' : 'The Doctarr is working on it'
    return detailed ? `${who}: ${problem.summary}` : who
  }
  if (reasons[0]) return reasons[0]
  if (downloads.some((d) => d.state === 'removing')) return 'Swapping a dead download for another'
  if (downloads.some((d) => d.state === 'grabbing')) return 'Starting the download'
  if (r.phase === 'imported') return `Imported, waiting for ${shownIn} to show it`
  // waiting for a release date is not Stuck: nothing is wrong and nobody can hurry it. unreleasedNote says it instead
  if (r.phase === 'unreleased') return null
  if (r.failed_searches) return `The search failed ${r.failed_searches === 1 ? 'once' : `${r.failed_searches} times`}, trying again`
  if (!r.empty_searches || r.searched_at === null || (r.next_search_at ?? 0) <= now) return 'Searching'
  const why = detailed && r.search_note ? `: ${r.search_note}` : ''
  // releases_on beside 'missing': a film searched before its home release
  const what = r.phase === 'missing' && r.releases_on !== null ? 'Still in cinemas, no good copy yet' : 'Nothing acceptable found'
  return `${what}, last searched ${agoText(now - r.searched_at)}${why}`
}

/** What a Request that waits for its release date shows in place of a Stuck reason. */
export const unreleasedNote = (r: Pick<RequestFacts, 'available_at' | 'phase' | 'releases_on'>): string | null =>
  r.available_at !== null || r.phase !== 'unreleased' ? null : `Not released yet${r.releases_on ? `, expected ${r.releases_on.slice(0, 10)}` : ''}`

/** What a Request shows while all it still downloads waits in qBittorrent's queue. */
export const queuedNote = (downloads: DownloadFacts[]): string | null => {
  const going = downloads.filter((d) => d.state === 'active' && d.finished_at === null)
  return going.length && going.every((d) => d.torrent_state === 'queuedDL') ? 'Waiting its turn to download.' : null
}

function downloadReason(d: DownloadFacts, now: number): string | null {
  if (d.finished_at !== null) return 'Waiting to import'
  if (d.protocol !== 'torrent') return null
  if (/^(stopped|paused)/.test(d.torrent_state ?? '')) return 'Paused in qBittorrent'
  // with queueing on in qBittorrent most downloads wait in line: that is not Stuck. queuedNote says it instead
  if (d.torrent_state === 'queuedDL') return null
  // the loop swaps a torrent with no file list after NO_METADATA_LIMIT; until then it is still starting
  if (!d.has_metadata) return d.idle_ms < NO_METADATA_LIMIT ? null : 'Fetching file list'
  if (d.idle_ms < STALLED_AFTER) return null
  return `Stalled at ${percentText(d.progress)}, last moved ${agoText(now - (d.moved_at ?? d.grabbed_at))}, ${d.seeders} seeder${d.seeders === 1 ? '' : 's'}`
}

// --- What the Admin could remove

export const COULD_GO_AVAILABLE_FOR = 90 * DAY
export const COULD_GO_UNPLAYED_FOR = 180 * DAY

/** How long a title is on the Leaving soon page before the Admin is expected to remove it. */
export const LEAVING_NOTICE = 14 * DAY

type Idle = { availableAt: number | null; lastWatched: number | null; keptAt?: number | null }

/** The moment a title came onto the list: 90 days Available and 180 since its last play, or since a Keep, which counts as one. */
export const listedSince = (t: Idle & { availableAt: number }): number =>
  Math.max(t.availableAt + COULD_GO_AVAILABLE_FOR, Math.max(t.lastWatched ?? t.availableAt, t.keptAt ?? 0) + COULD_GO_UNPLAYED_FOR)

/** Available for 90 days and not played or kept for 180; one never played counts from the day it became Available. The largest first. Nothing is removed by this. */
export const couldGo = <T extends Idle & { bytes: number }>(titles: T[], now: number): T[] =>
  titles.filter((t) => t.bytes > 0 && t.availableAt !== null && now >= listedSince({ ...t, availableAt: t.availableAt }))
    .sort((a, b) => b.bytes - a.bytes)

// --- Indexers

export type IndexerResult = { indexer: string; grabbed: number; finished: number; poor: boolean }
const POOR_FROM = 10
const POOR_UNDER = 0.2
/** The reasons that say something about the release itself. A swap the Admin asked for, a failed import and a removal by hand do not. */
const RELEASE_DIED = /^(It never started|It stopped at|The app reports that it failed)/

/** How many of each indexer's releases finished, the most used first. poor: 10 or more grabbed and under 1 in 5 finished. */
export function indexerResults(downloads: { indexer: string | null; state: string; forced: number; reason: string | null }[]): IndexerResult[] {
  const results = new Map<string, IndexerResult>()
  for (const d of downloads) {
    const finished = d.state === 'imported'
    if (!d.indexer || !(finished || (d.state === 'dead' && !d.forced && RELEASE_DIED.test(d.reason ?? '')))) continue
    const r = results.get(d.indexer) ?? { indexer: d.indexer, grabbed: 0, finished: 0, poor: false }
    results.set(d.indexer, { ...r, grabbed: r.grabbed + 1, finished: r.finished + Number(finished) })
  }
  return [...results.values()].map((r) => ({ ...r, poor: r.grabbed >= POOR_FROM && r.finished / r.grabbed < POOR_UNDER })).sort((a, b) => b.grabbed - a.grabbed)
}

// --- Request Log

export type LogStep = {
  id: number; kind: string; label: string; startedAt: string; endedAt: string | null; durationMs: number | null
  /** Admin only. */
  detail?: Record<string, unknown>
}

/** A Requester gets the steps and times and nothing else. Built field by field, so nothing new can slip through. */
export const stepsFor = (steps: LogStep[], role: 'admin' | 'requester'): LogStep[] =>
  role === 'admin' ? steps
  : steps.map(({ id, kind, label, startedAt, endedAt, durationMs }) => ({ id, kind, label, startedAt, endedAt, durationMs }))
