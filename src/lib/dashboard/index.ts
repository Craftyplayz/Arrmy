// The Admin's Dashboard: what every app says about who watches, listens, reads and downloads, gathered in one place.
// Read only. An app that does not answer leaves its part out and adds a notice; it never fails the page.
// Never read or kept: IP addresses, places and email addresses, which the apps would also give.
import { arr } from '../apps/arr.ts'
import { itemIds, type Listening, listeners, listeningNow, listeningSince, shelves } from '../apps/audiobookshelf.ts'
import { vpnPort, vpnStatus } from '../apps/gluetun.ts'
import { body, http } from '../apps/http.ts'
import { kavitaStats, type Reading } from '../apps/kavita.ts'
import { type NookSummary, nookSummary } from '../apps/nook.ts'
import { qbit } from '../apps/qbit.ts'
import { type HistoryRow, type Stream, tautulliActivity, tautulliAdded, tautulliHistory, tautulliResolutions } from '../apps/tautulli.ts'
import { db } from '../db.ts'
import { diskForecast } from '../doctarr/index.ts'
import { env } from '../env.ts'
import {
  activity, clock, daysOf, named, peopleRows, type Period, type Person, type Play, perDay, perHour, perWeekday, share, since, streamName, top, type Top,
} from './rules.ts'

// --- Answers are kept for a moment, so a page that refreshes every 10 seconds (and later an API) asks each app once.
type Kept = { at: number; value: Promise<unknown> }
const shared = globalThis as { arrmyDashboard?: Map<string, Kept> }
const kept = (shared.arrmyDashboard ??= new Map<string, Kept>())
const LIVE = 10_000, SLOW = 5 * 60_000

function cached<T>(key: string, ttl: number, ask: () => Promise<T>): Promise<T> {
  const have = kept.get(key)
  if (have && Date.now() - have.at < ttl) return have.value as Promise<T>
  const value = ask()
  kept.set(key, { at: Date.now(), value })
  value.catch(() => { if (kept.get(key)?.value === value) kept.delete(key) }) // a failure is asked again next time
  return value
}

/** The answer, or null and a notice naming the app. */
async function tried<T>(notices: Set<string>, app: string, asked: Promise<T>): Promise<T | null> {
  try {
    return await asked
  } catch (error) {
    console.error(`[dashboard] ${app}: ${(error as Error).message}`)
    notices.add(`${app} is not answering, so its part is missing.`)
    return null
  }
}

/** A picture only the apps hold, through /api/dashboard/img. */
export const picture = (from: 'plex' | 'abs' | 'kavita' | 'nook', id: string | number | null | undefined) =>
  id ? `/api/dashboard/img?${new URLSearchParams({ from, id: String(id) })}` : null

// --- Now
export type Session = {
  key: string; who: string; where: string; flags: { word: string; marked?: boolean }[]
  title: string; by: string | null; cover: string | null; square: boolean
  value: number; max: number; place: string; more: string; doing: 'watching' | 'listening' | 'reading'
}

function plexSession(s: Stream, i: number): Session {
  const tv = s.media_type === 'episode'
  const at = Number(s.view_offset) / 1000 || 0, length = Number(s.duration) / 1000 || 0
  const picture_ = s.stream_video_full_resolution && s.video_full_resolution && s.stream_video_full_resolution !== s.video_full_resolution
    ? `${s.video_full_resolution} to ${s.stream_video_full_resolution}` : s.stream_video_full_resolution || s.video_full_resolution
  const mbps = Number(s.bandwidth) ? `${(Number(s.bandwidth) / 1000).toFixed(1)} Mbps` : null
  const stream = streamName(s.transcode_decision)
  return {
    key: `plex-${i}`, who: s.friendly_name || s.user || 'Someone', where: `Plex on ${s.player || s.platform || s.product || 'a device'}`,
    flags: [...(stream ? [{ word: stream, marked: stream === 'Transcode' }] : []), ...(s.state === 'paused' ? [{ word: 'Paused' }] : s.state === 'buffering' ? [{ word: 'Buffering' }] : [])],
    title: tv ? `${s.grandparent_title}, season ${s.parent_media_index}, episode ${s.media_index}: ${s.title}` : `${s.title ?? s.full_title}${s.year ? ` (${s.year})` : ''}`,
    by: null, cover: picture('plex', tv ? s.grandparent_thumb || s.thumb : s.thumb), square: s.media_type === 'track',
    value: at, max: length || 1, place: `${clock(at)} of ${clock(length)}`,
    more: [picture_, mbps, s.location === 'lan' ? 'at home' : s.location ? 'away from home' : null].filter(Boolean).join(', '),
    doing: s.media_type === 'track' ? 'listening' : 'watching',
  }
}

const absSession = (s: Listening & { username: string }): Session => ({
  key: `abs-${s.id}`, who: s.username, where: `Audiobookshelf on ${s.deviceInfo?.clientName || s.deviceInfo?.deviceName || s.deviceInfo?.browserName || 'a device'}`,
  flags: [{ word: s.mediaType === 'podcast' ? 'Podcast' : 'Audiobook' }],
  title: s.mediaType === 'podcast' && s.mediaMetadata?.title ? `${s.mediaMetadata.title}: ${s.displayTitle}` : s.displayTitle ?? 'Untitled',
  by: s.mediaType === 'podcast' ? null : s.displayAuthor || null, cover: picture('abs', s.libraryItemId), square: true,
  value: s.currentTime ?? 0, max: s.duration || 1, place: `${clock(s.currentTime ?? 0)} of ${clock(s.duration ?? 0)}`,
  more: `Listening for ${clock(s.timeListening ?? 0)}`, doing: 'listening',
})

// Kavita keeps a session "active" long after the last page was turned: only one with a page in the last 10 minutes counts.
const FRESH = 10 * 60_000
const utc = (stamp: string | null | undefined) => (stamp ? Date.parse(/Z|[+-]\d\d:\d\d$/.test(stamp) ? stamp : `${stamp}Z`) : NaN)
export function kavitaSession(r: Reading, now: number): Session | null {
  const last = r.activityData.at(-1)
  if (!last) return null
  const seen = utc(last.endTimeUtc) || utc(last.startTimeUtc) || utc(r.startTimeUtc)
  if (!(now - seen < FRESH)) return null
  const page = Math.max(last.startPage ?? 0, last.endPage ?? 0)
  return {
    key: `kavita-${r.username}-${last.seriesId}`, who: r.username, where: `Kavita on ${[last.clientInfo?.browser, last.clientInfo?.deviceType].filter(Boolean).join(', ') || 'a device'}`,
    flags: last.libraryName ? [{ word: last.libraryName }] : [],
    title: [last.seriesName, last.chapterTitle].filter(Boolean).join(': '), by: null, cover: picture('kavita', last.seriesId), square: false,
    value: page, max: last.totalPages || 1, place: `Page ${page} of ${last.totalPages ?? '?'}`,
    more: `Reading for ${clock((now - utc(r.startTimeUtc)) / 1000)}`, doing: 'reading',
  }
}

// --- History
const plexPlay = (row: HistoryRow): Play | null => {
  const tv = row.media_type === 'episode'
  if (row.live || (!tv && row.media_type !== 'movie')) return null
  const key = tv ? row.grandparent_rating_key : row.rating_key
  if (!key) return null
  return {
    from: 'plex', who: row.friendly_name || row.user, kind: tv ? 'show' : 'film', key: `plex-${key}`,
    title: tv ? row.grandparent_title || row.full_title || 'A show' : `${row.title || row.full_title || 'A film'}${row.year ? ` (${row.year})` : ''}`,
    cover: picture('plex', row.thumb), at: (row.started || row.date) * 1000, seconds: Number(row.play_duration) || 0,
    device: row.platform || null, stream: streamName(row.transcode_decision),
  }
}

/** held: the ids Audiobookshelf still has, or null when that is not known. A podcast or book removed since has no cover to show. */
export const absPlay = (s: Listening, names: Map<string, string>, held: Set<string> | null = null): Play => ({
  from: 'audiobookshelf', who: names.get(s.userId) ?? 'Someone', whoId: s.userId, kind: s.mediaType === 'podcast' ? 'podcast' : 'audiobook', key: `abs-${s.libraryItemId}`,
  title: (s.mediaType === 'podcast' ? s.mediaMetadata?.title : s.displayTitle) || s.displayTitle || 'Untitled',
  by: s.displayAuthor || null, narrators: s.mediaMetadata?.narrators ?? [], genres: (s.mediaMetadata?.genres ?? []).filter((g) => !/^(audiobooks?|podcasts?)$/i.test(g)), // those two say nothing
  cover: !held || held.has(s.libraryItemId) ? picture('abs', s.libraryItemId) : null, at: s.startedAt,
  // counted in full, as Audiobookshelf's own total counts it, however long one stretch claims to be
  seconds: Math.max(s.timeListening ?? 0, 0), device: s.deviceInfo?.clientName || null,
})

const kindlePlays = (nook: NookSummary): Play[] => Object.entries(nook.days).map(([day, seconds]) => ({
  from: 'kindle', who: 'Kindle', kind: 'book', key: 'kindle', title: '', at: new Date(`${day}T12:00:00`).getTime(), seconds,
}))

// --- Downloads
type Torrent = { name: string; state: string; progress: number; dlspeed: number; eta: number; num_seeds: number; amount_left: number }
type Transfer = { dl_info_speed: number; up_info_speed: number; dl_rate_limit: number; up_rate_limit: number; alltime_dl: number; alltime_ul: number; global_ratio: string; dht_nodes: number }
const NEVER = 8_640_000 // qBittorrent's word for "no end in sight"

async function speedHistory(): Promise<number[]> {
  const end = Math.floor(Date.now() / 1000)
  const url = `${env.PROMETHEUS_URL}/api/v1/query_range?${new URLSearchParams({ query: 'qbittorrent_global_download_speed_bytes', start: String(end - 3600), end: String(end), step: '120' })}`
  const answer = await body<{ data?: { result?: { values?: [number, string][] }[] } }>(await http('prometheus', url, {}, 5000))
  return (answer.data?.result?.[0]?.values ?? []).map(([, value]) => Number(value) || 0)
}

async function downloads(notices: Set<string>) {
  const queue = (app: 'radarr' | 'sonarr' | 'lidarr') => cached(`queue-${app}`, LIVE, async () => (await arr(app, 5000).get<{ totalRecords: number }>('/queue?pageSize=1')).totalRecords)
  const [main, history, films, episodes, music, vpn, port] = await Promise.all([
    tried(notices, 'qBittorrent', cached('qbit', LIVE, () => qbit.get<{ server_state: Transfer; torrents?: Record<string, Torrent> }>('/sync/maindata', undefined, 5000))),
    cached('speeds', 60_000, speedHistory).catch(() => null), // no graph without Prometheus; nothing else depends on it
    tried(notices, 'Radarr', queue('radarr')), tried(notices, 'Sonarr', queue('sonarr')), tried(notices, 'Lidarr', queue('lidarr')),
    cached('vpn', LIVE, () => vpnStatus(5000)).catch(() => null), cached('vpn-port', LIVE, () => vpnPort(5000)).catch(() => 0),
  ])
  if (!main) return null
  const all = Object.values(main.torrents ?? {})
  const unfinished = all.filter((t) => t.amount_left > 0 && /DL$|^downloading$/.test(t.state))
  const moving = unfinished.filter((t) => t.dlspeed > 0).sort((a, b) => b.dlspeed - a.dlspeed)
  const state = main.server_state
  return {
    down: state.dl_info_speed, up: state.up_info_speed, downLimit: state.dl_rate_limit, upLimit: state.up_rate_limit,
    history: history && history.length > 1 ? history : null,
    active: moving.slice(0, 5).map((t) => ({ name: t.name, percent: Math.floor(t.progress * 100), speed: t.dlspeed, seeds: t.num_seeds, left: t.eta > 0 && t.eta < NEVER ? t.eta : null })),
    waiting: unfinished.length - Math.min(moving.length, 5),
    waitingNames: [...moving.slice(5), ...unfinished.filter((t) => t.dlspeed <= 0)].slice(0, 5).map((t) => ({ name: t.name, percent: Math.floor(t.progress * 100), seeds: t.num_seeds })),
    queue: { films, episodes, music },
    totals: { downloaded: state.alltime_dl, uploaded: state.alltime_ul, ratio: state.global_ratio, torrents: all.length },
    vpn: vpn === null ? null : { up: vpn === 'running', port }, peers: state.dht_nodes,
  }
}

// --- Library
async function library(notices: Set<string>) {
  const missing = (app: 'radarr' | 'sonarr') => async () => (await arr(app, 5000).get<{ totalRecords: number }>('/wanted/missing?pageSize=1')).totalRecords
  const [films, filmsMissing, shows, episodesMissing, abs, kavita, files, added, disks] = await Promise.all([
    tried(notices, 'Radarr', cached('films', SLOW, async () => (await arr('radarr', 15_000).get<unknown[]>('/movie')).length)),
    cached('films-missing', SLOW, missing('radarr')).catch(() => null),
    tried(notices, 'Sonarr', cached('shows', SLOW, async () => (await arr('sonarr', 15_000).get<unknown[]>('/series')).length)),
    cached('episodes-missing', SLOW, missing('sonarr')).catch(() => null),
    env.ABS_API_KEY ? tried(notices, 'Audiobookshelf', cached('shelves', SLOW, () => shelves())) : null,
    tried(notices, 'Kavita', cached('kavita-totals', SLOW, () => kavitaStats.totals())),
    cached('kavita-files', SLOW, () => kavitaStats.files()).catch(() => null),
    env.TAUTULLI_API_KEY ? tried(notices, 'Tautulli', cached('added', SLOW, () => tautulliAdded(8))) : null,
    cached('disks', 60_000, () => diskForecast()).catch(() => []),
  ])
  return {
    films, filmsMissing, shows, episodesMissing,
    shelves: (abs ?? []).map((s) => ({ name: s.name, podcasts: s.mediaType === 'podcast', items: s.totalItems ?? 0, seconds: s.totalDuration ?? 0 })),
    largest: (abs ?? []).flatMap((s) => (s.largestItems ?? []).map((i) => ({ title: i.title, size: i.size, kind: s.mediaType === 'podcast' ? 'podcast' : 'audiobook' }))).sort((a, b) => b.size - a.size).slice(0, 5),
    kavita: kavita && { series: kavita.seriesCount, files: kavita.totalFiles, ebooks: (files?.fileBreakdown ?? []).filter((f) => /^\.(epub|pdf)$/i.test(f.extension)).reduce((n, f) => n + f.totalFiles, 0) },
    added: (added ?? []).map((a) => ({
      title: [a.grandparent_title, a.parent_title, a.title].filter(Boolean).join(', '),
      cover: picture('plex', a.grandparent_thumb || a.parent_thumb || a.thumb), at: Number(a.added_at) * 1000 || null,
    })).filter((a) => a.cover).slice(0, 4),
    disks,
  }
}

// --- People
function accounts(absUsers: { id: string; username: string }[]): Person[] {
  const made = new Map((db().prepare("SELECT account_id, app_user_id FROM shared_accounts WHERE app = 'audiobookshelf' AND state = 'made' AND app_user_id IS NOT NULL").all() as { account_id: number; app_user_id: string }[])
    .map((r) => [r.account_id, r.app_user_id]))
  return (db().prepare('SELECT id, username, role, plays_as FROM accounts ORDER BY id').all() as { id: number; username: string; role: string; plays_as: string | null }[]).map((a) => {
    // as on "Your year": the Admin set Audiobookshelf up by hand, so its user is the one of exactly this name, or the only one of this name in another case
    const same = a.role === 'admin' ? absUsers.filter((u) => u.username.toLowerCase() === a.username.toLowerCase()) : []
    const own = same.find((u) => u.username === a.username) ?? (same.length === 1 ? same[0] : undefined)
    return { id: a.id, username: a.username, playsAs: a.plays_as, absId: made.get(a.id) ?? own?.id ?? null, kindle: a.role === 'admin' } // the Nook is the Admin's own
  })
}

const localDate = (at: number) => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

export async function dashboard(period: Period, now = Date.now()) {
  const notices = new Set<string>()
  const from = since(period, now), days = daysOf(period)
  const year = new Date(now).getFullYear()
  const nookFor = (y: number) => cached(`nook-${period}-${y}`, SLOW, () => nookSummary(days ?? 3660, y))

  const [streams, listening, reading, watchedRows, heard, absUsers, held, nook, resolutions, down, lib] = await Promise.all([
    env.TAUTULLI_API_KEY ? tried(notices, 'Tautulli', cached('streams', LIVE, tautulliActivity)) : null,
    env.ABS_API_KEY ? tried(notices, 'Audiobookshelf', cached('listening', LIVE, () => listeningNow())) : null,
    tried(notices, 'Kavita', cached('reading', LIVE, () => kavitaStats.reading())),
    env.TAUTULLI_API_KEY ? tried(notices, 'Tautulli', cached(`watched-${period}`, SLOW, () => tautulliHistory(from ? localDate(from) : undefined))) : null,
    env.ABS_API_KEY ? tried(notices, 'Audiobookshelf', cached(`heard-${period}`, SLOW, () => listeningSince(from))) : null,
    env.ABS_API_KEY ? cached('listeners', SLOW, () => listeners()).catch(() => []) : [],
    env.ABS_API_KEY ? cached('abs-items', SLOW, () => itemIds()).catch(() => null) : null,
    env.READING_NOOK_URL ? tried(notices, 'The Reading Nook', nookFor(year)) : null,
    env.TAUTULLI_API_KEY ? cached(`resolutions-${period}`, SLOW, () => tautulliResolutions(days ?? 36_500)).catch(() => null) : null,
    downloads(notices), library(notices),
  ])
  // early in a year it has no figures yet: last year's are shown until it has
  const kindleYear = nook && nook.year.seconds === 0 ? (await nookFor(year - 1).catch(() => null))?.year ?? nook.year : nook?.year ?? null

  const names = new Map(absUsers.map((u) => [u.id, u.username]))
  const plays: Play[] = [
    ...(watchedRows ?? []).map(plexPlay).filter((p): p is Play => p !== null),
    ...(heard ?? []).map((s) => absPlay(s, names, held)),
    ...(nook ? kindlePlays(nook) : []),
  ].filter((p) => p.at >= from)
  const sessions = [
    ...(streams ?? []).map(plexSession), ...(listening ?? []).map(absSession),
    ...(reading ?? []).map((r) => kavitaSession(r, now)).filter((s): s is Session => s !== null),
  ]
  const today = plays.filter((p) => localDate(p.at) === localDate(now))
  const todayBy = { watched: 0, listened: 0, read: 0 }
  for (const p of today) todayBy[activity(p.kind)] += p.seconds
  const requests = Object.fromEntries((db().prepare('SELECT requested_by AS who, count(*) AS n FROM requests WHERE requested_at >= ? GROUP BY requested_by').all(from) as { who: string; n: number }[]).map((r) => [r.who, r.n]))
  const books: Top[] = (nook?.books ?? []).map((b) => ({ key: `nook-${b.id}`, title: b.title, by: b.author, cover: picture('nook', b.id), plays: 0, seconds: b.seconds ?? 0, people: 1 })).slice(0, 5)

  return {
    notices: [...notices],
    sessions,
    kindle: nook?.current ? { title: nook.current.title, by: nook.current.author, cover: picture('nook', nook.current.id), progress: nook.current.progress ?? 0, last: nook.current.last ? nook.current.last * 1000 : null, today: nook.days[localDate(now)] ?? 0 } : null,
    today: { ...todayBy, people: new Set(today.map((p) => `${p.from}:${p.whoId ?? p.who}`)).size },
    downloads: down,
    popular: { film: top(plays, 'film'), show: top(plays, 'show'), audiobook: top(plays, 'audiobook'), podcast: top(plays, 'podcast'), book: books },
    named: { authors: named(plays, 'by'), narrators: named(plays, 'narrators'), genres: named(plays, 'genres') },
    people: peopleRows(accounts(absUsers), plays, requests),
    charts: {
      days: perDay(plays, now), hours: perHour(plays), weekdays: perWeekday(plays),
      streams: share(plays, 'stream'), devices: share(plays, 'device').slice(0, 5),
      pictures: Object.entries(resolutions ?? {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]),
    },
    library: lib,
    kindleYear,
    hasNook: !!env.READING_NOOK_URL,
  }
}
