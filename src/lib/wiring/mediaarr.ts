// Radarr and Sonarr: folders, naming, quality rules, download clients, webhook. Lidarr (lidarr.ts) shares some of it.
import { arr, type ArrApp } from '../apps/arr.ts'
import { hookToken } from '../apps/hookToken.ts'
import { env } from '../env.ts'
import { blank, ensureProvider, withFields, type Provider } from './provider.ts'
import { CUTOFF_SCORE, customFormats, formatBody, formatKey, PROFILE_NAME, profileBody, profileKey, type Media } from './qualityrules.ts'
import { dayPassed, getSetting, stamp } from './settings.ts'

type App = 'radarr' | 'sonarr'

// TRaSH-style names with the ids Plex reads
const NAMING = {
  radarr: {
    renameMovies: true,
    replaceIllegalCharacters: true,
    movieFolderFormat: '{Movie CleanTitle} ({Release Year}) {tmdb-{TmdbId}}',
    standardMovieFormat: '{Movie CleanTitle} ({Release Year}) {tmdb-{TmdbId}} {[Custom Formats]}[{Quality Full}]',
  },
  sonarr: {
    renameEpisodes: true,
    replaceIllegalCharacters: true,
    seriesFolderFormat: '{Series TitleYear} {tvdb-{TvdbId}}',
    seasonFolderFormat: 'Season {season:00}',
    standardEpisodeFormat: '{Series TitleYear} - S{season:00}E{episode:00} - {Episode CleanTitle} [{Quality Full}]',
    dailyEpisodeFormat: '{Series TitleYear} - {Air-Date} - {Episode CleanTitle} [{Quality Full}]',
    animeEpisodeFormat: '{Series TitleYear} - S{season:00}E{episode:00} - {Episode CleanTitle} [{Quality Full}]',
  },
}

/** Changes only these keys of a settings object, and only if one differs. */
export async function patch(app: ArrApp, path: string, wanted: Record<string, unknown>, current?: Record<string, unknown>) {
  current ??= await arr(app).get<Record<string, unknown>>(path)
  if (Object.entries(wanted).some(([k, v]) => current[k] !== v)) await arr(app).put(`${path}/${current.id}`, { ...current, ...wanted })
}

async function quality(app: App, media: Media) {
  const api = arr(app)
  const sizes = await api.get<{ minSize?: number; maxSize?: number; preferredSize?: number }[]>('/qualitydefinition')
  if (sizes.some((d) => d.minSize || d.maxSize != null || d.preferredSize != null)) {
    await api.put('/qualitydefinition/update', sizes.map((d) => ({ ...d, minSize: 0, maxSize: null, preferredSize: null })))
  }
  await patch(app, '/config/indexer', { maximumSize: 0 })

  const existing = await api.get<{ id: number; name: string }[]>('/customformat')
  let added = false
  for (const f of customFormats(media)) {
    const found = existing.find((e) => e.name === f.name)
    const wanted = formatBody(f)
    if (!found) {
      await api.post('/customformat', wanted)
      added = true
    } else if (formatKey(found) !== formatKey(wanted)) await api.put(`/customformat/${found.id}`, { id: found.id, ...wanted })
  }

  // only ids and names are read, and only a new format changes those
  const formats = added ? await api.get<{ id: number; name: string }[]>('/customformat') : existing
  const wanted = profileBody(media, await api.get('/qualityprofile/schema'), formats)
  const profile = (await api.get<{ id: number; name: string }[]>('/qualityprofile')).find((p) => p.name === PROFILE_NAME)
  if (!profile) await api.post('/qualityprofile', wanted)
  else if (profileKey(profile) !== profileKey(wanted)) await api.put(`/qualityprofile/${profile.id}`, { id: profile.id, ...wanted })
}

/** category: the app's name for the field, and the category. */
export async function downloadClients(app: ArrApp, category: Record<string, string>, usenet: boolean) {
  // never removed after import: torrents seed forever
  await ensureProvider(app, 'downloadclient', 'QBittorrent', 'qBittorrent',
    { enable: true, removeCompletedDownloads: false, removeFailedDownloads: true },
    { host: 'gluetun', port: 8080, useSsl: false, username: 'admin', password: env.QBIT_PASSWORD, ...category })
  await ensureProvider(app, 'downloadclient', 'Sabnzbd', 'SABnzbd',
    { enable: usenet, removeCompletedDownloads: true, removeFailedDownloads: true },
    { host: 'sabnzbd', port: 8080, useSsl: false, apiKey: env.SABNZBD_API_KEY, ...category })
}

/** The untagged delay profile, which covers everything. */
export async function defaultDelay<T extends { id: number; tags: number[] }>(app: ArrApp): Promise<T> {
  const delay = (await arr(app).get<T[]>('/delayprofile')).find((p) => !p.tags.length)
  if (!delay) throw new Error(`${app} has no default delay profile`)
  return delay
}

export async function webhook(app: ArrApp, events: Record<string, boolean>) {
  const api = arr(app)
  const url = `http://arrmy:3000/api/hooks/arr?token=${hookToken()}`
  let hook = (await api.get<Provider[]>('/notification')).find((n) => n.name === 'Arrmy')
  if (!hook) {
    // The app tests an enabled webhook before saving it, and that fails while Arrmy's hook isn't answering:
    // so it is created with every event off, then switched on with forceSave.
    const schema = await blank(app, 'notification', 'Webhook')
    const off = Object.fromEntries(Object.keys(events).map((k) => [k, false]))
    hook = await api.post<Provider>('/notification', { ...schema, ...off, name: 'Arrmy', fields: withFields(schema.fields, { url, method: 1 }) })
  }
  const current = hook
  if (current.fields.find((f) => f.name === 'url')?.value === url && Object.entries(events).every(([k, v]) => current[k] === v)) return
  await api.put(`/notification/${current.id}?forceSave=true`, { ...current, ...events, fields: withFields(current.fields, { url, method: 1 }) })
}

// RSS only brings new releases, and the apps' "cutoff unmet" search looks at quality positions only, which
// with one quality group never finds anything. So once a day, search the movies that settled for less.
async function searchSettled() {
  if (!dayPassed('search.settled')) return
  const api = arr('radarr')
  const profile = (await api.get<{ id: number; name: string }[]>('/qualityprofile')).find((p) => p.name === PROFILE_NAME)
  const movies = await api.get<{ id: number; monitored: boolean; qualityProfileId: number; hasFile: boolean }[]>('/movie')
  const ids = movies.filter((m) => m.monitored && m.hasFile && m.qualityProfileId === profile?.id).map((m) => m.id)
  const movieIds: number[] = []
  // the movie list leaves the files' scores out; only /moviefile has them
  for (let i = 0; i < ids.length; i += 100) {
    const files = await api.get<{ movieId: number; customFormatScore?: number }[]>(`/moviefile?${ids.slice(i, i + 100).map((id) => `movieId=${id}`).join('&')}`)
    movieIds.push(...files.filter((file) => (file.customFormatScore ?? Infinity) < CUTOFF_SCORE).map((file) => file.movieId))
  }
  if (movieIds.length) await api.post('/command', { name: 'MoviesSearch', movieIds })
  stamp('search.settled')
}

export async function mediaArr(app: App): Promise<void> {
  const media: Media = app === 'radarr' ? 'movie' : 'tv'
  const api = arr(app)
  // propers must not count: with one quality group a 720p PROPER would replace a 1080p
  await patch(app, '/config/mediamanagement', { copyUsingHardlinks: true, downloadPropersAndRepacks: 'doNotPrefer' })
  await patch(app, '/config/naming', NAMING[app])
  // Arrmy swaps failed downloads itself: the app searching too could grab twice
  await patch(app, '/config/downloadclient', { autoRedownloadFailed: false, autoRedownloadFailedFromInteractiveSearch: false })
  const path = `/data/media/${media === 'movie' ? 'movies' : 'tv'}`
  const roots = await api.get<{ path: string }[]>('/rootfolder')
  if (!roots.some((r) => r.path.replace(/\/$/, '') === path)) await api.post('/rootfolder', { path })
  await quality(app, media)
  const usenet = getSetting('usenet.enabled') === '1'
  await downloadClients(app, media === 'movie' ? { movieCategory: 'movies' } : { tvCategory: 'tv' }, usenet)
  await patch(app, '/delayprofile', { enableUsenet: usenet, enableTorrent: true, preferredProtocol: usenet ? 'usenet' : 'torrent' }, await defaultDelay(app))
  await webhook(app, { onGrab: true, onDownload: true, onUpgrade: true, onManualInteractionRequired: true, onHealthIssue: true, includeHealthWarnings: true, onHealthRestored: true })
  if (app === 'radarr') await searchSettled()
}
