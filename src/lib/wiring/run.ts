import { startAbbRelay } from '../abb/relay.ts'
import { bazarrWiring } from './bazarr.ts'
import { kapowarr } from './kapowarr.ts'
import { kavita } from './kavita.ts'
import { lazylibrarian } from './lazylibrarian.ts'
import { lidarr } from './lidarr.ts'
import { mangarr } from './mangarr.ts'
import { suwayomi } from './suwayomi.ts'
import { arrLogin, sabnzbd } from './logins.ts'
import { mediaArr } from './mediaarr.ts'
import { indexers, prowlarr } from './prowlarr.ts'
import { qbittorrent } from './qbittorrent.ts'
import { results } from './status.ts'

// qBittorrent first, for the upload cap; indexers last, because testing them takes minutes
const STEPS: [string, () => Promise<void>][] = [
  ['kavita', kavita], // first: until its Admin account exists, anyone on the network can claim it
  ['qbittorrent', qbittorrent],
  ['radarr login', () => arrLogin('radarr')],
  ['sonarr login', () => arrLogin('sonarr')],
  ['lidarr login', () => arrLogin('lidarr')],
  ['prowlarr login', () => arrLogin('prowlarr')],
  ['sabnzbd', sabnzbd],
  ['kapowarr', kapowarr], // early: it sets the login again if the Admin's password changed
  ['radarr', () => mediaArr('radarr')],
  ['sonarr', () => mediaArr('sonarr')],
  ['lidarr', lidarr],
  ['bazarr', bazarrWiring],
  ['lazylibrarian', lazylibrarian],
  ['prowlarr', prowlarr],
  ['indexers', indexers],
  ['mangarr', mangarr],
  ['suwayomi', suwayomi], // through Mangarr
]

/** Runs every step, whatever the others did; true if all succeeded. */
export async function runSteps(steps = STEPS): Promise<boolean> {
  let all = true
  for (const [step, run] of steps) {
    let error: string | null = null
    try {
      await run()
    } catch (caught) {
      all = false
      error = (caught as Error).message
      // said once per change, not every 30 seconds
      if (results.get(step)?.error !== error) console.error(`[wiring] ${step}: ${error}`)
    }
    results.set(step, { step, ok: !error, error, at: new Date().toISOString() })
  }
  return all
}

const shared = globalThis as { arrmyWiringStarted?: boolean }

/** Retries every 30 seconds until everything holds, then checks again every 10 minutes. */
export function startWiring(): void {
  if (shared.arrmyWiringStarted) return
  shared.arrmyWiringStarted = true
  startAbbRelay() // LazyLibrarian's way to AudioBook Bay; here so it runs once, with the server
  const tick = async () => {
    const ok = await runSteps()
    setTimeout(tick, ok ? 600_000 : 30_000).unref()
  }
  void tick()
}
