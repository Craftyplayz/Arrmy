// Mangarr: its root folder, qBittorrent and Prowlarr. Its login and API key come from the compose file.
// Its default file names already give one folder per series, which is what Kavita reads.
import { mangarr as app } from '../apps/mangarr.ts'
import { env } from '../env.ts'
import { getSetting, mark, setSetting } from './settings.ts'

const ROOT = '/data/media/comics/manga'

export async function mangarr(): Promise<void> {
  const api = app()
  if (!(await api.get<{ path: string }[]>('/rootfolders')).some((r) => r.path.replace(/\/$/, '') === ROOT)) await api.post('/rootfolders', { path: ROOT })

  const password = env.QBIT_PASSWORD
  if (!password) throw new Error('QBIT_PASSWORD is not set')
  const wanted = {
    qbittorrent_enabled: 'true',
    qbittorrent_url: env.QBIT_URL,
    qbittorrent_username: 'admin',
    qbittorrent_category: 'manga',
    downloads_dir: '/data/torrents', // it adds the category
    import_mode: 'hardlink', // the torrent keeps seeding
    torrent_monitor_enabled: 'true', // torrents also for chapters missing later, not only when a series is added
  }
  const current = await api.get<Record<string, string>>('/settings')
  // the password comes back masked, so what was given is remembered
  if (Object.entries(wanted).some(([k, v]) => current[k] !== v) || !current.qbittorrent_password || getSetting('login.mangarr.qbit') !== mark(password)) {
    await api.put('/settings', { ...wanted, qbittorrent_password: password })
    setSetting('login.mangarr.qbit', mark(password))
  }

  // it copies Prowlarr's indexers when connected, then daily by itself
  const prowlarr = await api.get<{ connected: boolean; url: string; error: string; indexers: unknown[] }>('/prowlarr')
  if (!prowlarr.connected || prowlarr.url !== env.PROWLARR_URL || prowlarr.error || !prowlarr.indexers.length) {
    if (!env.PROWLARR_API_KEY) throw new Error('PROWLARR_API_KEY is not set')
    await api.put('/prowlarr', { url: env.PROWLARR_URL, api_key: env.PROWLARR_API_KEY })
  }
}
