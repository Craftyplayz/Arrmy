// Kapowarr: login, folders, file names, ComicVine key and its one source, GetComics. init.mjs presets its API key and login.
import { kapowarr as app } from '../apps/kapowarr.ts'
import { env } from '../env.ts'
import { adminLogin, getSetting, mark, setSetting } from './settings.ts'

const ROOT = '/data/media/comics/comics' // Kavita's Comics library
const DOWNLOADS = '/data/torrents/kapowarr' // on the library's filesystem, so filing is a rename
const ISSUE = '{series_name} ({year}) Volume {volume_number} Issue {issue_number}'
// Kapowarr's own defaults: a folder per series, and names Kavita reads the series, volume and issue from
const SETTINGS = {
  rename_downloaded_files: true,
  volume_folder_naming: '{series_name}/Volume {volume_number} ({year})',
  file_naming: ISSUE,
  file_naming_empty: ISSUE,
  file_naming_special_version: '{series_name} ({year}) Volume {volume_number} {special_version}',
  file_naming_vai: '{series_name} ({year}) Volume {issue_number}',
  convert: true,
  format_preference: ['cbz'],
  // through the VPN's proxy: GetComics and its file hosts never see the home address
  proxy_type: 'http',
  proxy_host: 'gluetun',
  proxy_port: 8888,
}
// Kapowarr insists on all of them, in order of preference. The torrent one goes unused: it has no torrent client.
const SERVICES = ['Mega', 'MediaFire', 'WeTransfer', 'Pixeldrain', 'GetComics', 'GetComics (torrent)']

const trimmed = (folder: unknown) => String(folder).replace(/\/$/, '')

export async function kapowarr(): Promise<void> {
  const api = app()
  const current = await api.get<Record<string, unknown>>('/settings')

  // the login comes back masked, so what was given is remembered
  const { username, password } = adminLogin()
  const login = mark(`${username}:${password}`)
  if (!current.auth_username || !current.auth_password || getSetting('login.kapowarr') !== login) {
    await api.put('/settings', { auth_username: username, auth_password: password })
    setSetting('login.kapowarr', login)
  }

  if (trimmed(current.download_folder) !== DOWNLOADS || Object.entries(SETTINGS).some(([k, v]) => JSON.stringify(current[k]) !== JSON.stringify(v))) {
    await api.put('/settings', { ...SETTINGS, download_folder: DOWNLOADS })
  }

  // on its own: Kapowarr tries the key on ComicVine, and refuses everything sent with a key that fails
  const comicvine = env.COMICVINE_API_KEY?.trim()
  if (!comicvine) throw new Error('COMICVINE_API_KEY is not set')
  if (current.comicvine_api_key !== comicvine) await api.put('/settings', { comicvine_api_key: comicvine })

  if (!(await api.get<{ folder: string }[]>('/rootfolder')).some((r) => trimmed(r.folder) === ROOT)) await api.post('/rootfolder', { folder: ROOT })

  // last: Kapowarr reaches getcomics.org before it saves it
  if (!(await api.get<{ client_type: string }[]>('/indexers')).some((i) => i.client_type === 'GetComics')) {
    await api.post('/indexers', {
      download_type: 1, client_type: 'GetComics', enabled: true, title: 'GetComics', url: 'https://getcomics.org',
      gc_service_preference: SERVICES, gc_avoid_large_downloads: false,
    })
  }
}
