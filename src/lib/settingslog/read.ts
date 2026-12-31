// The settings of each app, as it gives them. Any failed or odd answer throws, so half a read never replaces a snapshot.
import { arr, type ArrApp } from '../apps/arr.ts'
import { bazarr } from '../apps/bazarr.ts'
import { kapowarr } from '../apps/kapowarr.ts'
import { mangarr } from '../apps/mangarr.ts'
import { qbit } from '../apps/qbit.ts'
import { sab } from '../apps/sabnzbd.ts'

export type Readers = Record<string, () => Promise<unknown>>

// config/ui is left out: it is cosmetic
const MEDIA = [
  'config/host', 'config/mediamanagement', 'config/naming', 'config/indexer', 'config/downloadclient', 'indexer', 'downloadclient',
  'notification', 'rootfolder', 'qualityprofile', 'customformat', 'qualitydefinition', 'remotepathmapping', 'importlist', 'tag',
]
const PROWLARR = ['config/host', 'indexer', 'applications', 'indexerproxy', 'downloadclient', 'appprofile', 'tag']

function object<T>(app: string, value: T): T {
  if (!value || typeof value !== 'object') throw new Error(`${app}: the answer holds no settings`)
  return value
}

async function arrSettings(app: ArrApp, paths: string[]) {
  const api = arr(app)
  return Object.fromEntries(await Promise.all(paths.map(async (path) => [path, object(app, await api.get(`/${path}`))])))
}

export const READERS: Readers = {
  radarr: () => arrSettings('radarr', MEDIA),
  sonarr: () => arrSettings('sonarr', MEDIA),
  lidarr: () => arrSettings('lidarr', [...MEDIA, 'metadataprofile', 'config/metadataprovider']),
  prowlarr: () => arrSettings('prowlarr', PROWLARR),
  qbittorrent: async () => ({
    preferences: object('qbittorrent', await qbit.get('/app/preferences')),
    categories: object('qbittorrent', await qbit.get('/torrents/categories')),
  }),
  bazarr: async () => object('bazarr', await bazarr.get('/system/settings')),
  mangarr: async () => {
    const api = mangarr()
    // when Prowlarr was last copied is no setting
    const { prowlarr_sync, ...settings } = object('mangarr', await api.get<Record<string, unknown>>('/settings'))
    return { settings, rootfolder: object('mangarr', await api.get('/rootfolders')) }
  },
  kapowarr: async () => {
    const api = kapowarr()
    const [settings, roots, indexers] = await Promise.all(['/settings', '/rootfolder', '/indexers'].map(async (path) => object('kapowarr', await api.get(path))))
    // a root folder's size is the disk, not a setting
    return { settings, rootfolder: (roots as { folder: string }[]).map((r) => r.folder), indexers }
  },
  sabnzbd: async () => {
    const { misc, servers, categories } = object('sabnzbd', (await sab<{ config: Record<string, unknown> }>('get_config')).config)
    return { misc, servers, categories }
  },
}
