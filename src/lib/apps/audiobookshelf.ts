// Audiobookshelf is protected. Everything Arrmy may do with its library is here: read, ask for a scan of the one
// library that holds the audiobooks, and, each only on the Admin's click for that one book, set an item's cover and set
// its chapters (requests/shelf.ts). Never its title, author, narrator, series or other metadata, so never its "match".
// (Accounts are in abs-users.ts.)
import { env } from '../env.ts'
import { type Chapter, lacks } from '../requests/shelfrules.ts'
import type { Progress } from '../yearrules.ts'
import { body, http } from './http.ts'

/** GET /status needs no key. */
export async function audiobookshelfVersion(timeout?: number): Promise<string | null> {
  const response = await http('audiobookshelf', `${env.ABS_URL}/status`, {}, timeout)
  return (await body<{ serverVersion?: string }>(response)).serverVersion ?? null
}

async function call<T>(path: string, method: 'GET' | 'POST' = 'GET', timeout = 60_000, json?: unknown): Promise<T> {
  if (!env.ABS_API_KEY) throw new Error('ABS_API_KEY is not set')
  return body<T>(await http('audiobookshelf', `${env.ABS_URL}/api${path}`, { method, headers: { Authorization: `Bearer ${env.ABS_API_KEY}`, ...(json !== undefined && { 'content-type': 'application/json' }) }, body: JSON.stringify(json) }, timeout))
}

/** The library that reads /audiobooks and nothing else: never "Books" or "Podcasts". */
export async function audiobookLibrary(timeout?: number): Promise<string> {
  const { libraries } = await call<{ libraries: { id: string; mediaType: string; folders: { fullPath: string }[] }[] }>('/libraries', 'GET', timeout)
  const found = libraries.find((l) => l.mediaType === 'book' && l.folders.length === 1 && l.folders[0]!.fullPath === '/audiobooks')
  if (!found) throw new Error('Audiobookshelf has no library for /audiobooks')
  return found.id
}

/** folder: where it is in the library, like "Jane Austen/Emma". */
export async function audiobooks(): Promise<{ id: string; title: string; author: string | null; narrator: string | null; folder: string; lacks: ReturnType<typeof lacks> }[]> {
  const { results } = await call<{ results: { id: string; relPath?: string; isMissing?: boolean; media?: { coverPath?: string | null; numChapters?: number; duration?: number; metadata?: { title?: string; subtitle?: string; authorName?: string; narratorName?: string } } }[] }>(
    `/libraries/${await audiobookLibrary()}/items?limit=0&minified=1`)
  return results.filter((i) => !i.isMissing).map(({ id, relPath, media }) => {
    const { title, subtitle, authorName, narratorName } = media?.metadata ?? {}
    return { id, title: [title, subtitle].filter(Boolean).join(': '), author: authorName || null, narrator: narratorName || null, folder: relPath ?? '',
      lacks: media ? lacks({ coverPath: media.coverPath, chapters: media.numChapters, duration: media.duration }) : { cover: false, chapters: false } }
  })
}

/** A user's listening time, "YYYY-MM-DD" to seconds, podcasts too. Admin key. */
export const listeningDays = async (userId: string, timeout?: number) =>
  (await call<{ days?: Record<string, number> }>(`/users/${encodeURIComponent(userId)}/listening-stats`, 'GET', timeout)).days ?? {}

export const mediaProgress = async (userId: string, timeout?: number) =>
  (await call<{ mediaProgress?: Progress[] }>(`/users/${encodeURIComponent(userId)}`, 'GET', timeout)).mediaProgress ?? []

export const scanAudiobooks = async () => { await call(`/libraries/${await audiobookLibrary()}/scan`, 'POST') }

export const audiobookItem = (id: string) =>
  call<{ media: { coverPath?: string | null; duration?: number; chapters?: unknown[]; metadata: { title?: string; authorName?: string; asin?: string } } }>(
    `/items/${encodeURIComponent(id)}?expanded=1`)

export const coverSearch = async (title: string, author: string, provider: string) =>
  (await call<{ results?: string[] }>(`/search/covers?${new URLSearchParams({ title, author, provider })}`)).results ?? []

/** Audnexus's answer as it is; one it does not know comes back as { error }. */
export const chapterLookup = (asin: string) => call<unknown>(`/search/chapters?${new URLSearchParams({ asin, region: 'us' })}`)

export const setCover = async (id: string, url: string) => { await call(`/items/${encodeURIComponent(id)}/cover`, 'POST', 60_000, { url }) }
export const setChapters = async (id: string, chapters: Chapter[]) => { await call(`/items/${encodeURIComponent(id)}/chapters`, 'POST', 60_000, { chapters }) }
