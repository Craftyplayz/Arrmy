// Lidarr: a music Request is chosen albums of one artist, as a show's is chosen seasons. Its items are Lidarr's album ids.
// Arrmy searches and grabs releases itself, album by album, as for the others: Lidarr is never told to search.
import { posix } from 'node:path'
import { arr } from '../apps/arr.ts'
import { HttpError } from '../apps/http.ts'
import { releaseGroups } from '../apps/musicbrainz.ts'
import { openProblem } from '../problems.ts'
import { PROFILE_NAME } from '../wiring/qualityrules.ts'
import type { Title } from './media.ts'
import { type Album, albumsOf, type RequestDbRow } from './store.ts'

export const MUSIC_ROOT = '/data/media/music'
/** How long Lidarr may take to list a new artist's albums before it counts as not working. */
const LISTING = 5 * 60_000

const api = () => arr('lidarr')
/** The public metadata server behind a lookup sometimes answers 500 once. */
const lookup = <T>(path: string): Promise<T> => api().get<T>(path).catch(() => api().get<T>(path))

const art = (x: any, cover: string, remote: string | undefined): string | null =>
  remote ?? x.images?.find((i: any) => i.coverType === cover)?.remoteUrl ?? null

const artistTitle = (a: any): Title => ({
  mediaType: 'music', mbid: a.foreignArtistId, title: a.artistName, author: a.disambiguation || null, year: null,
  poster: art(a, 'poster', a.remotePoster), overview: a.overview ?? '', tmdbId: null, tvdbId: null, seasons: null,
  backdrop: null, rating: null, runtime: null, genres: Array.isArray(a.genres) ? a.genres.slice(0, 3) : [], trailer: null,
})

const albumTitle = (a: any): Title => ({
  mediaType: 'music', mbid: a.artist.foreignArtistId, albumMbid: a.foreignAlbumId, title: a.title, author: a.artist.artistName,
  year: Number(a.releaseDate?.slice(0, 4)) || null, poster: art(a, 'cover', a.remoteCover), overview: '', tmdbId: null, tvdbId: null, seasons: null,
  backdrop: null, rating: null, runtime: null, genres: [], trailer: null,
})

/** Artists and albums in turns, each in Lidarr's order. An album leads to its artist's page. */
export async function findMusic(term: string): Promise<Title[]> {
  const q = encodeURIComponent(term)
  const [artists, albums] = await Promise.all([lookup<any[]>(`/artist/lookup?term=${q}`), lookup<any[]>(`/album/lookup?term=${q}`)])
  const a = artists.filter((x) => x.foreignArtistId).map(artistTitle)
  const b = albums.filter((x) => x.foreignAlbumId && x.artist?.foreignArtistId && ['Album', 'EP'].includes(x.albumType)
    && (x.secondaryTypes ?? []).every((t: string) => t === 'Studio')).map(albumTitle)
  return Array.from({ length: Math.max(a.length, b.length) }, (_, i) => [a[i], b[i]].flatMap((t) => t ?? [])).flat()
}

const lookupArtist = async (mbid: string): Promise<any> =>
  (await lookup<any[]>(`/artist/lookup?term=lidarr:${mbid}`)).find((a) => a.foreignArtistId === mbid)

/** mbid: a checked MusicBrainz id, as everywhere here. */
export async function artistOf(mbid: string): Promise<Title | undefined> {
  const found = await lookupArtist(mbid)
  return found && artistTitle(found)
}

// checked again: everything done to the artist rests on it being this one
const inLidarr = async (mbid: string): Promise<any> => (await api().get<any[]>(`/artist?mbId=${mbid}`)).find((a) => a.foreignArtistId === mbid)
const albumsIn = (artistId: number) => api().get<any[]>(`/album?artistId=${artistId}`)

const allIn = (a: any): boolean => (a.statistics?.trackCount > 0 && a.statistics.trackFileCount >= a.statistics.trackCount) || a.statistics?.percentOfTracks >= 100
const future = (date: string | undefined) => !!date && Date.parse(date) > Date.now()

export type ArtistAlbum = { mbid: string; title: string; year: number | null; releasesOn: string | null; available: boolean }
const album = (mbid: string, title: string, date: string | undefined, available: boolean): ArtistAlbum => ({
  mbid, title, year: Number(date?.slice(0, 4)) || null, releasesOn: future(date) ? date!.slice(0, 10) : null, available,
})

/** The artist's albums and EPs, oldest first: Lidarr's when it has the artist, MusicBrainz's when not (yet). */
export async function artistAlbums(mbid: string): Promise<ArtistAlbum[]> {
  const artist = await inLidarr(mbid)
  const listed = artist ? await albumsIn(artist.id) : []
  const albums = listed.length
    ? listed.map((a) => album(a.foreignAlbumId, a.title, a.releaseDate, allIn(a)))
    : (await releaseGroups(mbid)).map((g) => album(g.id, g.title, g['first-release-date'], false))
  return albums.sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999) || a.title.localeCompare(b.title))
}

async function profileId(path: '/qualityprofile' | '/metadataprofile'): Promise<number> {
  const found = (await api().get<{ id: number; name: string }[]>(path)).find((p) => p.name === PROFILE_NAME)
  if (!found) throw new Error(`Lidarr has no ${PROFILE_NAME} profile yet: waiting for the Wiring`)
  return found.id
}

/**
 * Adds the artist if Lidarr lacks it, and monitors exactly the chosen albums, never "all" or "future".
 * False while Lidarr is still setting the artist up: it lists the albums some time after the artist is added.
 * An album it still doesn't list after that is a Problem, and the others go ahead.
 */
export async function ensureArtist(r: RequestDbRow): Promise<boolean> {
  const chosen = albumsOf(r).map((a) => a.mbid)
  const artist = await inLidarr(r.mbid)
  if (!artist) {
    const found = await lookupArtist(r.mbid)
    if (!found) throw new HttpError('Lidarr does not know this artist', 404)
    await api().post('/artist', {
      ...found, monitored: true, monitorNewItems: 'none', rootFolderPath: MUSIC_ROOT,
      qualityProfileId: await profileId('/qualityprofile'), metadataProfileId: await profileId('/metadataprofile'),
      // Lidarr applies this once it has the albums, over anything set before then
      addOptions: { monitor: 'none', albumsToMonitor: chosen, searchForMissingAlbums: false },
    })
    return false
  }
  const waiting = Date.now() - r.asked_at < LISTING
  if (artist.addOptions) {
    if (waiting) return false
    await api().post('/command', { name: 'RefreshArtist', artistId: artist.id })
    throw new HttpError('Lidarr has not finished adding the artist', 404)
  }
  const albums = (await albumsIn(artist.id)).filter((a) => chosen.includes(a.foreignAlbumId))
  if (albums.length < chosen.length) {
    if (waiting) return false
    await api().post('/command', { name: 'RefreshArtist', artistId: artist.id })
    const missing = albumsOf(r).filter((c) => !albums.some((a) => a.foreignAlbumId === c.mbid)).map((c) => c.title)
    openProblem('nothing-found', `Lidarr does not list ${missing.length} chosen album${missing.length === 1 ? '' : 's'} of ${r.title}`, { missing }, r.id)
  }
  // the profile is set when first requested, then left alone in case the Admin picks another in Lidarr
  const first = r.app_id !== artist.id
  if (!artist.monitored || first) {
    await api().put(`/artist/${artist.id}`, { ...artist, monitored: true, ...(first && { qualityProfileId: await profileId('/qualityprofile') }) })
  }
  const albumIds = albums.filter((a) => !a.monitored).map((a) => a.id)
  if (albumIds.length) await api().put('/album/monitor', { albumIds, monitored: true })
  return true
}

/** Null while Lidarr lacks the artist or, for a while, one of the chosen albums. unlisted: how many it still lacks after that. */
export async function readArtist(r: RequestDbRow) {
  const artist = await inLidarr(r.mbid)
  if (!artist || artist.addOptions) return null
  const listed = new Map((await albumsIn(artist.id)).map((a) => [a.foreignAlbumId, a]))
  const albums: (Album & { id: number })[] = []
  const items = [], wanted = albumsOf(r)
  for (const chosen of wanted) {
    const a = listed.get(chosen.mbid)
    if (!a) {
      if (Date.now() - r.asked_at < LISTING) return null
      continue
    }
    const hasFile = allIn(a)
    albums.push({ ...chosen, id: a.id, available: hasFile })
    items.push({ id: a.id as number, season: a.id as number, number: null, aired: !future(a.releaseDate), airsOn: (a.releaseDate ?? null) as string | null, hasFile, fileId: null })
  }
  return { appId: artist.id as number, items, albums, unlisted: wanted.length - albums.length }
}

export const trackFiles = (artistId: number) => api().get<{ id: number; albumId: number; path: string }[]>(`/trackfile?artistId=${artistId}`)

// A track of the library: at least a folder below the root, and nothing that could climb out of it
const inLibrary = (path: unknown) => {
  if (typeof path !== 'string' || path.split('/').some((s) => s === '.' || s === '..') || path.endsWith('/')) return false
  const clean = posix.normalize(path)
  return clean.startsWith(`${MUSIC_ROOT}/`) && clean.slice(MUSIC_ROOT.length + 1).split('/').length >= 2
}
const gone = (error: unknown) => { if (!(error instanceof HttpError && error.status === 404)) throw error }

/**
 * Deletes the chosen albums' tracks one by one; Lidarr is never told to delete files by artist or album, so a wrong answer
 * from it cannot take a folder. The artist goes only when Lidarr lists its albums and tracks and no other has any.
 * dropDownloads: given the album ids once they are unmonitored, so nothing new is grabbed meanwhile.
 */
export async function removeAlbums<T>(r: RequestDbRow, dropDownloads: (artistId: number, albumIds: Set<number>) => Promise<T>): Promise<T | undefined> {
  const artist = await inLidarr(r.mbid)
  if (!artist) return
  const chosen = new Set(albumsOf(r).map((a) => a.mbid)), albums = await albumsIn(artist.id)
  const ours = new Set<number>(albums.filter((a) => chosen.has(a.foreignAlbumId)).map((a) => a.id))
  if (ours.size) await api().put('/album/monitor', { albumIds: [...ours], monitored: false })
  const dropped = await dropDownloads(artist.id, ours)
  const files = await trackFiles(artist.id)
  for (const f of files) if (ours.has(f.albumId) && inLibrary(f.path)) await api().del(`/trackfile/${f.id}`).catch(gone)
  const others = files.some((f) => !ours.has(f.albumId)) || albums.some((a) => !ours.has(a.id) && (a.monitored || a.statistics?.trackFileCount > 0))
  // an empty list proves nothing: the artist stays
  if (albums.length && files.length && !others) await api().del(`/artist/${artist.id}?deleteFiles=false&addImportListExclusion=false`).catch(gone)
  return dropped
}
