import { arr } from '../apps/arr.ts'
import { vpnStatus } from '../apps/gluetun.ts'
import { HttpError } from '../apps/http.ts'
import { env } from '../env.ts'
import { ensureProvider, withFields, type Provider } from './provider.ts'
import { dayPassed, stamp } from './settings.ts'

async function tagId(label: string): Promise<number> {
  const api = arr('prowlarr')
  const found = (await api.get<{ id: number; label: string }[]>('/tag')).find((t) => t.label === label)
  return (found ?? (await api.post<{ id: number }>('/tag', { label }))).id
}

/** The proxies, then Radarr, Sonarr, Lidarr and LazyLibrarian as Applications. */
export async function prowlarr(): Promise<void> {
  // An indexer proxy applies only to indexers with its tag, so Prowlarr's calls to Radarr and Sonarr stay direct.
  await ensureProvider('prowlarr', 'indexerproxy', 'Http', 'VPN', { tags: [await tagId('vpn')] }, { host: 'gluetun', port: 8888 })
  await ensureProvider('prowlarr', 'indexerproxy', 'FlareSolverr', 'FlareSolverr', { tags: [await tagId('flaresolverr')] }, { host: 'http://gluetun:8191' })
  for (const [name, baseUrl, apiKey] of [['Radarr', 'http://radarr:7878', env.RADARR_API_KEY], ['Sonarr', 'http://sonarr:8989', env.SONARR_API_KEY], ['Lidarr', 'http://lidarr:8686', env.LIDARR_API_KEY], ['LazyLibrarian', 'http://lazylibrarian:5299', env.LAZYLIBRARIAN_API_KEY]]) {
    await ensureProvider('prowlarr', 'applications', name!, name!, { syncLevel: 'fullSync' }, { prowlarrUrl: 'http://prowlarr:9696', baseUrl, apiKey })
  }
}

type Category = { id: number; subCategories?: Category[] }
export type Indexer = Provider & {
  definitionName: string
  protocol: string
  privacy: string
  language?: string
  description?: string
  indexerUrls?: string[]
  capabilities?: { categories?: Category[] }
}

const ADULT = /xxx|porn|adult|hentai|\bsex/i

const ids = (categories: Category[] = []): number[] => categories.flatMap((c) => [c.id, ...ids(c.subCategories)])
// movies, TV, music and audiobooks (3000 to 3999), books (7000 to 7999)
const carried = (id: number) => id === 2000 || id === 5000 || (id >= 3000 && id < 4000) || (id >= 7000 && id < 8000)

/** Public English torrent indexers that carry movies, TV, music or books and aren't adult sites. */
export const wanted = (i: Indexer): boolean =>
  i.protocol === 'torrent' &&
  i.privacy === 'public' &&
  !!i.language?.startsWith('en') &&
  ids(i.capabilities?.categories).some(carried) &&
  !ADULT.test(`${i.name} ${i.description ?? ''}`)

export async function indexers(): Promise<void> {
  const api = arr('prowlarr', 180_000) // adding one runs Prowlarr's own test, which can be slow
  const have = await api.get<Indexer[]>('/indexer')
  const added = new Set(have.map((i) => i.definitionName))
  const todo = (await api.get<Indexer[]>('/indexer/schema')).filter(
    (i) => wanted(i) && !added.has(i.definitionName) && dayPassed(`indexer.failed.${i.definitionName}`),
  )
  let count = have.length
  if (todo.length) {
    // with the VPN down every test would fail, and be left for a day
    // shortcut: a VPN that drops mid-run still marks the rest failed until tomorrow
    if ((await vpnStatus()) !== 'running') throw new Error('The VPN is not running; indexers are tested through it')
    const appProfileId = (await api.get<{ id: number }[]>('/appprofile'))[0]?.id
    const tags = [await tagId('vpn'), await tagId('flaresolverr')]
    const add = async ({ presets, ...indexer }: Indexer) => {
      // the site's own address first, then its mirrors: one can be blocked from the VPN while another is not
      // shortcut: three addresses at most; raise it if an indexer only answers on a later one
      const preset = indexer.fields.find((f) => f.name === 'baseUrl')?.value
      const urls = [...new Set([preset, ...(indexer.indexerUrls ?? [])].filter(Boolean))].slice(0, 3)
      for (const baseUrl of urls.length ? urls : [undefined]) {
        try {
          await api.post('/indexer', { ...indexer, fields: withFields(indexer.fields, { baseUrl }), enable: true, appProfileId, tags, priority: 25 })
          count++
          return
        } catch (error) {
          // 400 is Prowlarr saying the test failed, and a test that hangs past our timeout failed too: one slow site must
          // not hold up the rest every 30 seconds. Anything else is Prowlarr's own trouble.
          const rejected = error instanceof HttpError && error.status === 400
          if (!rejected && !/timeout/i.test((error as Error).message)) throw error
          if (!rejected) break // a mirror after a hang would cost another three minutes
        }
      }
      stamp(`indexer.failed.${indexer.definitionName}`)
    }
    for (let i = 0; i < todo.length; i += 3) await Promise.all(todo.slice(i, i + 3).map(add))
  }
  if (!count) throw new Error('No indexer has passed its test yet; failed ones are tried again tomorrow')
}
