// Mangarr: its root folder, qBittorrent and torrent search. Its login and API key come from the compose file.
// Its default file names already give one folder per series, which is what Kavita reads.
import { mangarr as app } from '../apps/mangarr.ts'
import { env } from '../env.ts'
import { getSetting, mark, setSetting } from './settings.ts'

const ROOT = '/data/media/comics/manga'
// Mangarr lives in gluetun's network, where no container name resolves; qBittorrent is beside it
const QBIT = 'http://127.0.0.1:8080'

export async function mangarr(): Promise<void> {
  const api = app()
  if (!(await api.get<{ path: string }[]>('/rootfolders')).some((r) => r.path.replace(/\/$/, '') === ROOT)) await api.post('/rootfolders', { path: ROOT })

  const password = env.QBIT_PASSWORD
  if (!password) throw new Error('QBIT_PASSWORD is not set')
  const wanted = {
    qbittorrent_enabled: 'true',
    qbittorrent_url: QBIT,
    qbittorrent_username: 'admin',
    qbittorrent_category: 'manga',
    downloads_dir: '/data/torrents', // it adds the category
    import_mode: 'hardlink', // the torrent keeps seeding
    torrent_monitor_enabled: 'true', // torrents also for chapters missing later, not only when a series is added
    source_nyaa_enabled: 'true', // its own torrent search, off by default
  }
  const current = await api.get<Record<string, string>>('/settings')
  // the password comes back masked, so what was given is remembered
  if (Object.entries(wanted).some(([k, v]) => current[k] !== v) || !current.qbittorrent_password || getSetting('login.mangarr.qbit') !== mark(password)) {
    await api.put('/settings', { ...wanted, qbittorrent_password: password })
    setSetting('login.mangarr.qbit', mark(password))
  }

  // Prowlarr cannot be reached by name from there, and Mangarr asks every indexer before it downloads a new series from
  // the manga sites: unreachable ones hold that up for many minutes
  if ((await api.get<{ connected: boolean }>('/prowlarr')).connected) await api.del('/prowlarr')
}
