// Radarr, Sonarr and Lidarr behind one shape: a movie is a Request with one item, a show has one item per episode, an
// artist one per chosen album. What only Lidarr needs is in music.ts.
import { arr } from '../apps/arr.ts'
import { HttpError } from '../apps/http.ts'
import { qbit } from '../apps/qbit.ts'
import { PROFILE_NAME } from '../wiring/qualityrules.ts'
import { ensureArtist, readArtist, trackFiles } from './music.ts'
import { CATEGORY, isBook, type Item, type MediaType, type Release, type Torrent } from './rules.ts'
import { type Album, type RequestDbRow, seasonsOf } from './store.ts'

export function appFor(type: MediaType) {
  if (isBook(type)) throw new Error('LazyLibrarian looks after books')
  if (type === 'podcast') throw new Error('Audiobookshelf looks after podcasts')
  if (type === 'manga') throw new Error('Mangarr looks after manga')
  if (type === 'comic') throw new Error('Kapowarr looks after comics')
  return type === 'movie' ? 'radarr' : type === 'music' ? 'lidarr' : 'sonarr'
}
export const appName = (type: MediaType) => (isBook(type) ? 'LazyLibrarian' : type === 'podcast' ? 'Audiobookshelf' : type === 'manga' ? 'Mangarr' : type === 'comic' ? 'Kapowarr' : type === 'movie' ? 'Radarr' : type === 'music' ? 'Lidarr' : 'Sonarr')
const upper = (id?: string) => id?.toUpperCase() || null
// a search asks every indexer and can take minutes; just under fetch's own 5 minute limit
const SEARCH_TIMEOUT = 280_000
const GRAB_TIMEOUT = 60_000
const LOOKUP_TIMEOUT = 20_000 // a page waits for it

// --- Lookup

export type Title = {
  /** Of a podcast, manga or comic: the library has it already. */
  owned?: boolean
  /** Of a manga: ongoing or complete, and the chapters and volumes known. Of a comic: its issues. */
  about?: string
  mediaType: MediaType; title: string; year: number | null; poster: string | null; overview: string
  tmdbId: number | null; tvdbId: number | null; seasons: number[] | null
  /** Of a book: OpenLibrary's number. Of a podcast iTunes', of a manga MangaUpdates', of a comic ComicVine's. */
  workId?: number; author?: string | null
  /** Of a movie or show in a search: TMDB's popularity, when known. */
  popularity?: number
  /** Of music: the artist's MusicBrainz id, and the album's when the result is one album. */
  mbid?: string; albumMbid?: string
  // for the title page; each is missing when the app does not give it
  backdrop: string | null; rating: number | null; runtime: number | null; genres: string[]; trailer: string | null
}

const toTitle = (mediaType: MediaType, x: any): Title => ({
  mediaType, title: x.title, year: x.year || null, overview: x.overview ?? '',
  poster: x.remotePoster ?? x.images?.find((i: any) => i.coverType === 'poster')?.remoteUrl ?? null,
  tmdbId: x.tmdbId || null, tvdbId: x.tvdbId || null, popularity: typeof x.popularity === 'number' ? x.popularity : undefined,
  backdrop: x.images?.find((i: any) => i.coverType === 'fanart')?.remoteUrl ?? null,
  rating: (mediaType === 'movie' ? x.ratings?.tmdb?.value : x.ratings?.value) || null, runtime: x.runtime || null,
  genres: Array.isArray(x.genres) ? x.genres.slice(0, 3) : [],
  trailer: typeof x.youTubeTrailerId === 'string' && /^[\w-]{6,20}$/.test(x.youTubeTrailerId) ? `https://www.youtube.com/watch?v=${x.youTubeTrailerId}` : null,
  seasons: mediaType === 'tv' ? (x.seasons ?? []).map((s: any) => s.seasonNumber).sort((a: number, b: number) => a - b) : null,
})

export async function lookup(mediaType: MediaType, term: string): Promise<Title[]> {
  const found = await arr(appFor(mediaType), LOOKUP_TIMEOUT).get<any[]>(`/${mediaType === 'movie' ? 'movie' : 'series'}/lookup?term=${encodeURIComponent(term)}`)
  return found.map((x) => toTitle(mediaType, x)).filter((t) => (mediaType === 'movie' ? t.tmdbId : t.tvdbId))
}

const lookupRaw = async (mediaType: MediaType, id: number): Promise<any> =>
  mediaType === 'movie'
    ? arr('radarr', LOOKUP_TIMEOUT).get(`/movie/lookup/tmdb?tmdbId=${id}`)
    : (await arr('sonarr', LOOKUP_TIMEOUT).get<any[]>(`/series/lookup?term=tvdb:${id}`)).find((s) => s.tvdbId === id)

export async function lookupOne(mediaType: MediaType, id: number): Promise<Title | undefined> {
  const found = await lookupRaw(mediaType, id)
  return found && toTitle(mediaType, found)
}

// --- The movie or show in the app

const find = async (r: RequestDbRow): Promise<any> =>
  (await arr(appFor(r.media_type)).get<any[]>(r.media_type === 'movie' ? `/movie?tmdbId=${r.external_id}` : `/series?tvdbId=${r.external_id}`))[0]

/** Adds it with the Arrmy profile, monitored, without the app's own search; or puts an existing one right. False: not ready yet. */
export async function ensureAdded(r: RequestDbRow): Promise<boolean> {
  if (r.media_type === 'music') return ensureArtist(r)
  const movie = r.media_type === 'movie'
  const api = arr(appFor(r.media_type)), path = movie ? '/movie' : '/series'
  const existing = await find(r)
  const profile = async () => {
    const found = (await api.get<{ id: number; name: string }[]>('/qualityprofile')).find((p) => p.name === PROFILE_NAME)
    if (!found) throw new Error(`${appName(r.media_type)} has no ${PROFILE_NAME} profile yet: waiting for the Wiring`)
    return found.id
  }
  const wanted = seasonsOf(r) ?? []
  if (!existing) {
    const found = await lookupRaw(r.media_type, r.external_id)
    if (!found) throw new HttpError(`${appName(r.media_type)} does not know this title`, 404)
    await api.post(path, {
      ...found, monitored: true, qualityProfileId: await profile(), rootFolderPath: `/data/media/${CATEGORY[r.media_type]}`,
      ...(movie
        ? { minimumAvailability: 'released', addOptions: { searchForMovie: false } }
        : {
          seasonFolder: true, monitorNewItems: 'none',
          seasons: found.seasons.map((s: any) => ({ ...s, monitored: wanted.includes(s.seasonNumber) })),
          // skip: leave the episodes as their seasons say
          addOptions: { monitor: 'skip', searchForMissingEpisodes: false, searchForCutoffUnmetEpisodes: false },
        }),
    })
    return true
  }
  const change: any = { monitored: true }
  // set when first requested, then left alone in case the Admin picks another profile in the app
  if (r.app_id !== existing.id) change.qualityProfileId = await profile()
  const off = (s: any) => wanted.includes(s.seasonNumber) && !s.monitored
  if (!movie && existing.seasons.some(off)) change.seasons = existing.seasons.map((s: any) => (off(s) ? { ...s, monitored: true } : s))
  if (Object.entries(change).some(([k, v]) => existing[k] !== v)) await api.put(`${path}/${existing.id}`, { ...existing, ...change })
  if (!movie) {
    const episodes = await api.get<any[]>(`/episode?seriesId=${existing.id}`)
    const episodeIds = episodes.filter((e) => wanted.includes(e.seasonNumber) && !e.monitored).map((e) => e.id)
    if (episodeIds.length) await api.put('/episode/monitor', { episodeIds, monitored: true })
  }
  return true
}

/** Every show in Sonarr with the seasons it lists, in one call. */
export const readShows = () => arr('sonarr').get<{ id: number; tvdbId: number; seasons: { seasonNumber: number }[] }[]>('/series')
export const readEpisodes = (showId: number) => arr('sonarr').get<any[]>(`/episode?seriesId=${showId}`)

/** early: a film still in cinemas. lengths: minutes the film runs and its file runs, where both are known. */
export type Media = { appId: number; items: Item[]; movieFile?: string; albums?: Album[]; unlisted?: number; early?: boolean; lengths?: { film: number; file: number } }

/** Radarr's "2:29:13" in minutes. */
const minutes = (runTime?: string) => Math.round((runTime ?? '').split(':').reduce((sum, n) => sum * 60 + Number(n), 0) / 60) || 0

/** Null when the app doesn't have it, or is still loading its episodes. */
export async function readMedia(r: RequestDbRow): Promise<Media | null> {
  if (r.media_type === 'music') return readArtist(r)
  const found = await find(r)
  if (!found) return null
  if (r.media_type === 'movie') {
    const dates = [found.digitalRelease, found.physicalRelease].filter(Boolean).sort()
    // Radarr waits for the home release; good copies often come earlier, so Arrmy searches from the day it is in cinemas
    const early = !found.isAvailable && found.status === 'inCinemas'
    return {
      appId: found.id, movieFile: found.movieFile?.path, early,
      lengths: { film: found.runtime || 0, file: minutes(found.movieFile?.mediaInfo?.runTime) },
      items: [{
        id: found.id, season: null, number: null, aired: found.isAvailable || early, airsOn: dates[0] ?? found.releaseDate ?? null,
        hasFile: !!found.hasFile, fileId: found.movieFile?.id ?? null,
      }],
    }
  }
  const episodes = await readEpisodes(found.id)
  if (!episodes.length && found.status !== 'upcoming') return null
  const seasons = seasonsOf(r) ?? []
  return {
    appId: found.id,
    items: episodes.filter((e) => seasons.includes(e.seasonNumber)).map((e) => ({
      id: e.id, season: e.seasonNumber, number: e.episodeNumber, aired: !!e.airDateUtc && Date.parse(e.airDateUtc) <= Date.now(),
      airsOn: e.airDateUtc ?? null, hasFile: e.hasFile, fileId: e.episodeFileId || null,
    })),
  }
}

/** What Plex must show: each item with its file. */
export async function filesOf(r: RequestDbRow, media: Media): Promise<{ season: number | null; number: number | null; file: string | null }[]> {
  if (r.media_type === 'movie') return [{ season: null, number: null, file: media.movieFile ?? null }]
  if (r.media_type === 'music') {
    const ours = new Set(media.items.map((i) => i.id))
    return (await trackFiles(media.appId)).filter((f) => ours.has(f.albumId)).map((f) => ({ season: null, number: null, file: f.path }))
  }
  const files = new Map((await arr('sonarr').get<any[]>(`/episodefile?seriesId=${media.appId}`)).map((f) => [f.id, f.path as string]))
  return media.items.filter((i) => i.hasFile).map((i) => ({ season: i.season, number: i.number, file: files.get(i.fileId!) ?? null }))
}

// --- Queue and history

export type QueueItem = {
  id: number; appId: number; itemId: number; hash: string; title: string; size: number; left: number; status: string
  state: string; protocol: string; indexer: string | null; quality: string | null; path: string | null; downloadId: string
  /** What the app says is wrong with it. */
  messages: string[]
}

/** Lidarr says TorrentDownloadProtocol where the others say torrent. */
const protocolOf = (p: string) => (/torrent/i.test(p) ? 'torrent' : /usenet/i.test(p) ? 'usenet' : p)

// a season pack has one line per episode, all with the same hash; a discography one per album
export async function readQueue(type: MediaType): Promise<QueueItem[]> {
  const { records } = await arr(appFor(type)).get<{ records: any[] }>('/queue?page=1&pageSize=5000')
  return records.filter((q) => q.downloadId && (q.movieId ?? q.episodeId ?? q.albumId)).map((q) => ({
    id: q.id, appId: q.movieId ?? q.seriesId ?? q.artistId, itemId: q.movieId ?? q.episodeId ?? q.albumId, hash: upper(q.downloadId)!, downloadId: q.downloadId,
    title: q.title, size: q.size, left: q.sizeleft, status: q.status, state: q.trackedDownloadState, protocol: protocolOf(q.protocol),
    indexer: q.indexer ?? null, quality: q.quality?.quality?.name ?? null, path: q.outputPath ?? null,
    messages: (q.statusMessages ?? []).flatMap((m: any) => (m.messages?.length ? m.messages : [m.title])).concat(q.errorMessage ?? []),
  }))
}

export type HistoryItem = {
  event: string; at: number; hash: string | null; title: string; guid?: string; file?: string; itemId: number; quality: string | null; languages: string[]
}

export async function readHistory(type: MediaType, appId: number): Promise<HistoryItem[]> {
  const path = type === 'movie' ? `/history/movie?movieId=${appId}` : type === 'music' ? `/history/artist?artistId=${appId}` : `/history/series?seriesId=${appId}`
  const rows = await arr(appFor(type)).get<any[]>(path)
  return rows.map((h) => ({
    // Lidarr's word for a download that was imported whole, once per album
    event: h.eventType === 'downloadImported' ? 'downloadFolderImported' : h.eventType, at: Date.parse(h.date), hash: upper(h.downloadId), title: h.sourceTitle, guid: h.data?.guid, file: h.data?.importedPath,
    itemId: h.movieId ?? h.episodeId ?? h.albumId, quality: h.quality?.quality?.name ?? null, languages: (h.languages ?? []).map((l: any) => l.name),
  }))
}

/** Removes a download through the app, so the app remembers never to grab it again and doesn't search by itself. */
export const blocklist = (type: MediaType, queueId: number, removeFromClient: boolean) =>
  arr(appFor(type)).del(`/queue/${queueId}?removeFromClient=${removeFromClient}&blocklist=true&skipRedownload=true`)

export const refreshQueue = (type: MediaType) => arr(appFor(type)).post('/command', { name: 'RefreshMonitoredDownloads' })

/** Copy means a hard link here, and never moves the files the torrent seeds. */
export const importAgain = (type: MediaType, q: QueueItem | undefined) =>
  q?.path
    ? arr(appFor(type)).post('/command', {
      name: type === 'movie' ? 'DownloadedMoviesScan' : type === 'music' ? 'DownloadedAlbumsScan' : 'DownloadedEpisodesScan', path: q.path, downloadClientId: q.downloadId, importMode: 'copy',
    })
    : refreshQueue(type)

// --- Releases

/** Every release the app finds, in its own order. season: of a show, or the album's id for music. */
export async function readReleases(type: MediaType, appId: number, season: number | null): Promise<Release[]> {
  const found = await arr(appFor(type), SEARCH_TIMEOUT)
    .get<any[]>(type === 'movie' ? `/release?movieId=${appId}` : type === 'music' ? `/release?albumId=${season}` : `/release?seriesId=${appId}&seasonNumber=${season}`)
  return found.map((x) => ({
    guid: x.guid, indexerId: x.indexerId, title: x.title, indexer: x.indexer, size: x.size, quality: x.quality?.quality?.name ?? 'Unknown',
    languages: (x.languages ?? []).map((l: any) => l.name), seeders: x.seeders ?? null, peers: x.leechers ?? null, protocol: protocolOf(x.protocol),
    infoHash: upper(x.infoHash), items: type === 'movie' ? [appId] : type === 'music' ? [season!] : (x.mappedEpisodeInfo ?? []).map((e: any) => e.id),
    acceptable: !x.rejected && !x.temporarilyRejected, reasons: x.rejections ?? [],
  }))
}

export const sendRelease = (type: MediaType, appId: number, release: Pick<Release, 'guid' | 'indexerId' | 'items'>) =>
  arr(appFor(type), GRAB_TIMEOUT).post('/release', {
    guid: release.guid, indexerId: release.indexerId,
    ...(type === 'movie' ? { movieId: appId } : type === 'music' ? { artistId: appId, albumId: release.items[0] } : { seriesId: appId }),
  })

// --- qBittorrent

export const readTorrents = (hashes: string[]) => qbit.get<Torrent[]>('/torrents/info', { hashes: hashes.join('|').toLowerCase() })
export const deleteTorrents = (torrents: Torrent[]) =>
  qbit.post('/torrents/delete', { hashes: torrents.map((t) => t.hash).join('|'), deleteFiles: 'true' })
/** connected, firewalled or disconnected: qBittorrent's own word, not the VPN's. */
export const connection = async (timeout?: number) => (await transfer(timeout)).connection_status
export const transfer = (timeout?: number) =>
  qbit.get<{ connection_status: string; dl_info_speed?: number; dl_rate_limit?: number }>('/transfer/info', undefined, timeout)
