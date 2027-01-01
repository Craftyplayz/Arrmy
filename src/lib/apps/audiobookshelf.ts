// Audiobookshelf is protected. Everything Arrmy may do with its library is here: read, and ask for a scan of the one
// library that holds the audiobooks. (Accounts are in abs-users.ts.)
import { env } from '../env.ts'
import { body, http } from './http.ts'

/** GET /status needs no key. */
export async function audiobookshelfVersion(timeout?: number): Promise<string | null> {
  const response = await http('audiobookshelf', `${env.ABS_URL}/status`, {}, timeout)
  return (await body<{ serverVersion?: string }>(response)).serverVersion ?? null
}

async function call<T>(path: string, method: 'GET' | 'POST' = 'GET', timeout = 60_000): Promise<T> {
  if (!env.ABS_API_KEY) throw new Error('ABS_API_KEY is not set')
  return body<T>(await http('audiobookshelf', `${env.ABS_URL}/api${path}`, { method, headers: { Authorization: `Bearer ${env.ABS_API_KEY}` } }, timeout))
}

/** The library that reads /audiobooks and nothing else: never "Books" or "Podcasts". */
export async function audiobookLibrary(timeout?: number): Promise<string> {
  const { libraries } = await call<{ libraries: { id: string; mediaType: string; folders: { fullPath: string }[] }[] }>('/libraries', 'GET', timeout)
  const found = libraries.find((l) => l.mediaType === 'book' && l.folders.length === 1 && l.folders[0]!.fullPath === '/audiobooks')
  if (!found) throw new Error('Audiobookshelf has no library for /audiobooks')
  return found.id
}

/** folder: where it is in the library, like "Jane Austen/Emma". */
export async function audiobooks(): Promise<{ id: string; title: string; author: string | null; narrator: string | null; folder: string }[]> {
  const { results } = await call<{ results: { id: string; relPath?: string; isMissing?: boolean; media?: { metadata?: { title?: string; subtitle?: string; authorName?: string; narratorName?: string } } }[] }>(
    `/libraries/${await audiobookLibrary()}/items?limit=0&minified=1`)
  return results.filter((i) => !i.isMissing).map(({ id, relPath, media }) => {
    const { title, subtitle, authorName, narratorName } = media?.metadata ?? {}
    return { id, title: [title, subtitle].filter(Boolean).join(': '), author: authorName || null, narrator: narratorName || null, folder: relPath ?? '' }
  })
}

export const scanAudiobooks = async () => { await call(`/libraries/${await audiobookLibrary()}/scan`, 'POST') }
