// MusicBrainz, asked only for the albums of an artist Lidarr doesn't have yet: its API lists none before the artist is added.
// Lidarr's metadata is MusicBrainz's, so the ids are the same ones.
import { env } from '../env.ts'
import { body, http } from './http.ts'

export type ReleaseGroup = { id: string; title: string; 'first-release-date'?: string; 'secondary-types'?: string[] }

const PAGE = 100
const PAUSE = 1100 // it allows one request a second, and says it is busy when it is
const KEPT_FOR = 3_600_000
const MOST_KEPT = 500

type Cache = { turn: Promise<unknown>; kept: Map<string, { at: number; albums: Promise<ReleaseGroup[]> }> }
// on globalThis because Next bundles pages and actions apart, and the limit is the process's
const globals = globalThis as { arrmyMusicBrainz?: Cache }
const cache = () => (globals.arrmyMusicBrainz ??= { turn: Promise.resolve(), kept: new Map() })

/** One call at a time, the next one a pause after the last ended. */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const c = cache(), result = c.turn.then(work)
  c.turn = result.catch(() => {}).then(() => new Promise<void>((ok) => void setTimeout(ok, PAUSE).unref()))
  return result
}

async function page(query: string): Promise<{ 'release-group-count': number; 'release-groups': ReleaseGroup[] }> {
  for (let tries = 1; ; tries++) {
    try {
      return await inTurn(async () => body(await http('musicbrainz', `${env.MUSICBRAINZ_URL}/ws/2/release-group?${query}`, { headers: { 'User-Agent': 'Arrmy (self-hosted media requests)' } }, 20_000)))
    } catch (error) {
      if (tries >= 3) throw error
    }
  }
}

async function ask(artist: string): Promise<ReleaseGroup[]> {
  const all: ReleaseGroup[] = []
  // shortcut: the first 500 albums and EPs; nobody has that many studio ones
  for (let offset = 0, total = 1; offset < Math.min(total, 500); offset += PAGE) {
    const found = await page(`artist=${artist}&type=album%7Cep&release-group-status=website-default&limit=${PAGE}&offset=${offset}&fmt=json`)
    total = found['release-group-count']
    all.push(...found['release-groups'])
  }
  return all.filter((g) => !g['secondary-types']?.length)
}

/** Albums and EPs with an official release, studio only: what Lidarr's Arrmy metadata profile lists. artist: a checked MusicBrainz id. */
export function releaseGroups(artist: string): Promise<ReleaseGroup[]> {
  const { kept } = cache(), before = kept.get(artist)
  if (before && Date.now() - before.at < KEPT_FOR) return before.albums
  const albums = ask(artist)
  kept.delete(artist)
  kept.set(artist, { at: Date.now(), albums })
  if (kept.size > MOST_KEPT) kept.delete(kept.keys().next().value!)
  albums.catch(() => kept.delete(artist))
  return albums
}
