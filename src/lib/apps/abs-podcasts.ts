// Audiobookshelf is protected. Everything Arrmy may do about podcasts is here, and these are the only routes:
//   GET  /api/libraries                          read: find the Podcasts library
//   GET  /api/libraries/:id/items                read: the podcasts it has
//   GET  /api/search/podcast                     read: its own podcast search (iTunes)
//   POST /api/podcasts/feed                      a read-through of an RSS feed
//   POST /api/podcasts                           a new podcast
//   POST /api/podcasts/:id/download-episodes     the first episodes of that new podcast
// Nothing that exists is edited, scanned or deleted, and the AudioBooks and Books libraries are never touched.
import { env } from '../env.ts'
import { body, http } from './http.ts'

async function call<T>(path: string, data?: unknown, timeout = 60_000): Promise<T> {
  if (!env.ABS_API_KEY) throw new Error('ABS_API_KEY is not set')
  const headers = { Authorization: `Bearer ${env.ABS_API_KEY}`, ...(data !== undefined && { 'Content-Type': 'application/json' }) }
  return body<T>(await http('audiobookshelf', `${env.ABS_URL}/api${path}`, data === undefined ? { headers } : { method: 'POST', headers, body: JSON.stringify(data) }, timeout))
}

/** The library that reads /podcasts and nothing else. */
export async function podcastLibrary(timeout?: number): Promise<{ libraryId: string; folderId: string }> {
  const { libraries } = await call<{ libraries: { id: string; mediaType: string; folders: { id: string; fullPath: string }[] }[] }>('/libraries', undefined, timeout)
  const found = libraries.find((l) => l.mediaType === 'podcast' && l.folders.length === 1 && l.folders[0]!.fullPath === '/podcasts')
  if (!found) throw new Error('Audiobookshelf has no library for /podcasts')
  return { libraryId: found.id, folderId: found.folders[0]!.id }
}

export type ShelfPodcast = { title: string; feedUrl: string | null; itunesId: string | null; folder: string; episodes: number }

export async function shelfPodcasts(): Promise<ShelfPodcast[]> {
  const { libraryId } = await podcastLibrary()
  const { results } = await call<{ results: { relPath?: string; media?: { numEpisodes?: number; metadata?: { title?: string; feedUrl?: string; itunesId?: string | number } } }[] }>(
    `/libraries/${encodeURIComponent(libraryId)}/items?limit=0&minified=1`)
  return results.map(({ relPath, media }) => ({
    title: media?.metadata?.title ?? '', feedUrl: media?.metadata?.feedUrl || null, itunesId: media?.metadata?.itunesId ? String(media.metadata.itunesId) : null,
    folder: relPath ?? '', episodes: media?.numEpisodes ?? 0,
  }))
}

export type FoundPodcast = {
  itunesId: number; artistId: string | null; title: string; artist: string | null; cover: string | null; feedUrl: string
  genres: string[]; releaseDate: string | null; pageUrl: string | null; explicit: boolean
}

/** One without a feed cannot be subscribed to, so it is left out. */
export async function searchPodcasts(term: string): Promise<FoundPodcast[]> {
  const found = await call<any[]>(`/search/podcast?term=${encodeURIComponent(term)}`, undefined, 20_000)
  return found.filter((p) => Number.isSafeInteger(p.id) && p.id > 0 && p.title && p.feedUrl).map((p) => ({
    itunesId: p.id, artistId: p.artistId ? String(p.artistId) : null, title: String(p.title), artist: p.artistName || null, cover: p.cover || null, feedUrl: String(p.feedUrl),
    genres: (p.genres ?? []).filter((g: unknown) => typeof g === 'string' && g && g !== 'Podcasts'), releaseDate: p.releaseDate || null, pageUrl: p.pageUrl || null, explicit: !!p.explicit,
  }))
}

export type Feed = {
  metadata: { title?: string; author?: string; description?: string; image?: string; language?: string; type?: string }
  episodes: { publishedAt: number | null; [key: string]: unknown }[]
}

export const readFeed = async (rssFeed: string): Promise<Feed> => (await call<{ podcast: Feed }>('/podcasts/feed', { rssFeed })).podcast

/** The new podcast's library item id. Audiobookshelf refuses a path it already has a podcast at. */
export async function createPodcast(data: { libraryId: string; folderId: string; path: string; media: unknown }): Promise<string> {
  const { id } = await call<{ id?: string }>('/podcasts', data, 120_000)
  if (!id) throw new Error('Audiobookshelf did not say which podcast it added')
  return id
}

/** Only ever for the podcast createPodcast has just returned. */
export const downloadFirstEpisodes = async (newPodcastId: string, episodes: Feed['episodes']): Promise<void> => {
  await call(`/podcasts/${encodeURIComponent(newPodcastId)}/download-episodes`, episodes)
}
