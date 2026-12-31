import { env } from '../env.ts'
import { body, http } from './http.ts'

/** Needs no login and changes nothing. */
export async function plexVersion(timeout?: number): Promise<string | null> {
  const response = await http('plex', `${env.PLEX_URL}/identity`, { headers: { Accept: 'application/json' } }, timeout)
  return (await body<{ MediaContainer?: { version?: string } }>(response)).MediaContainer?.version ?? null
}

// Everything below needs PLEX_TOKEN.
const plex = async (path: string): Promise<any> =>
  (await body<any>(await http('plex', env.PLEX_URL + path, { headers: { Accept: 'application/json', 'X-Plex-Token': env.PLEX_TOKEN ?? '' } })))?.MediaContainer

const sections = async (type: 'movie' | 'tv'): Promise<any[]> =>
  ((await plex('/library/sections'))?.Directory ?? []).filter((s: any) => s.type === (type === 'movie' ? 'movie' : 'show'))

const filesIn = (item: any): string[] => (item.Media ?? []).flatMap((m: any) => (m.Part ?? []).map((p: any) => p.file))

/** Whether Plex shows the movie, or every one of these episodes. Matched by TMDB or TVDB id, or by the file itself. */
export async function plexHas(type: 'movie' | 'tv', id: number, wanted: { season: number | null; number: number | null; file: string | null }[]): Promise<boolean> {
  const guid = `${type === 'movie' ? 'tmdb' : 'tvdb'}://${id}`
  const files = new Set<string>(), episodes = new Set<string>()
  for (const section of await sections(type)) {
    const items: any[] = (await plex(`/library/sections/${section.key}/all?type=${type === 'movie' ? 1 : 2}&includeGuids=1`))?.Metadata ?? []
    const matches = items.filter((i) => i.Guid?.some((g: any) => g.id === guid))
    if (type === 'movie') {
      if (matches.length) return true
      for (const file of items.flatMap(filesIn)) files.add(file)
    } else for (const show of matches) {
      for (const episode of (await plex(`/library/metadata/${show.ratingKey}/allLeaves`))?.Metadata ?? []) {
        episodes.add(`${episode.parentIndex}x${episode.index}`)
        for (const file of filesIn(episode)) files.add(file)
      }
    }
  }
  return wanted.length > 0 && wanted.every((w) => (w.file !== null && files.has(w.file)) || episodes.has(`${w.season}x${w.number}`))
}

/** Asks Plex to look for new files in its movie or show libraries. */
export async function plexScan(type: 'movie' | 'tv'): Promise<void> {
  for (const section of await sections(type)) await plex(`/library/sections/${section.key}/refresh`)
}
