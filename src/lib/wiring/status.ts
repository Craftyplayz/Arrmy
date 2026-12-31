import { arr } from '../apps/arr.ts'
import { audiobookshelfVersion } from '../apps/audiobookshelf.ts'
import { bazarr } from '../apps/bazarr.ts'
import { kapowarr } from '../apps/kapowarr.ts'
import { kavita } from '../apps/kavita.ts'
import { lazylibrarian } from '../apps/lazylibrarian.ts'
import { mangarr } from '../apps/mangarr.ts'
import { vpnStatus } from '../apps/gluetun.ts'
import { plexVersion } from '../apps/plex.ts'
import { qbit } from '../apps/qbit.ts'
import { sab } from '../apps/sabnzbd.ts'

export type AppStatus = { app: string; up: boolean; version: string | null; error: string | null }
export type StepResult = { step: string; ok: boolean; error: string | null; at: string }

const TIMEOUT = 5000

const checks: Record<string, () => Promise<string | null>> = {
  ...Object.fromEntries(
    (['radarr', 'sonarr', 'lidarr', 'prowlarr'] as const).map((app) => [app, async () => (await arr(app, TIMEOUT).get<{ version: string }>('/system/status')).version]),
  ),
  // qBittorrent's own word: the VPN can report healthy while it is cut off
  qbittorrent: async () => {
    const { connection_status } = await qbit.get<{ connection_status: string }>('/transfer/info', undefined, TIMEOUT)
    if (connection_status === 'disconnected') throw new Error('qBittorrent is disconnected')
    return qbit.get<string>('/app/version', undefined, TIMEOUT)
  },
  bazarr: async () => (await bazarr.get<{ data: { bazarr_version: string } }>('/system/status', TIMEOUT)).data.bazarr_version,
  sabnzbd: async () => (await sab<{ version: string }>('version', {}, TIMEOUT)).version,
  gluetun: async () => {
    const status = await vpnStatus(TIMEOUT)
    if (status !== 'running') throw new Error(`The VPN is ${status}`)
    return null // its control server key has no version route
  },
  lazylibrarian: () => lazylibrarian.version(TIMEOUT),
  kavita: () => kavita.version(TIMEOUT),
  kapowarr: async () => (await kapowarr(TIMEOUT).get<{ version: string }>('/system/about')).version,
  mangarr: async () => (await mangarr(TIMEOUT).get<{ version: string }>('/system/status')).version,
  // only Mangarr can reach it. Longer: once an hour Mangarr first waits up to 8 seconds for the extension list
  suwayomi: async () => {
    const { state, message, version } = await mangarr(12_000).get<{ state: string; message: string; version: string }>('/suwayomi')
    if (state !== 'ready') throw new Error(message || `Mangarr says: ${state}`)
    return version
  },
  plex: () => plexVersion(TIMEOUT),
  audiobookshelf: () => audiobookshelfVersion(TIMEOUT),
}

export function appsStatus(): Promise<AppStatus[]> {
  return Promise.all(
    Object.entries(checks).map(async ([app, check]) => {
      try {
        return { app, up: true, version: await check(), error: null }
      } catch (error) {
        return { app, up: false, version: null, error: (error as Error).message }
      }
    }),
  )
}

// on globalThis: Next can load this module once for instrumentation and again for pages
const shared = globalThis as { arrmyWiring?: Map<string, StepResult> }
export const results = (shared.arrmyWiring ??= new Map<string, StepResult>())

export const wiringStatus = (): StepResult[] => [...results.values()]
