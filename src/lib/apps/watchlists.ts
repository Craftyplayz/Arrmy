// Reads a watchlist from Trakt, a Plex RSS feed, or the Plex owner's account. Errors carry no URL, header or answer:
// those hold the feed id, the token and the client id.
import { env } from '../env.ts'
import { guidIds, type Ids, whole } from '../requests/watchlistrules.ts'
import { HttpError } from './http.ts'

export type Entry = { mediaType: 'movie' | 'tv'; ids: Ids }
/** count: how long the list is, also with entries that name no id. */
export type List = { count: number; entries: Entry[] }

/** Its message holds only what this file wrote, so it may be shown. */
export class ReadError extends HttpError {}

const MAX_BYTES = 2 * 1024 * 1024
const MAX_PAGES = 20

async function request(url: URL, headers: Record<string, string>, redirect: 'error' | 'manual' = 'error'): Promise<Response> {
  let response: Response
  try {
    response = await fetch(url, { headers, redirect, signal: AbortSignal.timeout(20_000) })
  } catch {
    throw new ReadError('no answer', 0)
  }
  if (response.ok || (redirect === 'manual' && response.status >= 300 && response.status < 400)) return response
  await response.body?.cancel()
  throw new ReadError(`answered ${response.status}`, response.status)
}

async function json(response: Response): Promise<any> {
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for await (const chunk of response.body ?? []) {
      if ((size += chunk.length) > MAX_BYTES) break
      chunks.push(chunk)
    }
    if (size <= MAX_BYTES) return JSON.parse(Buffer.concat(chunks).toString())
  } catch { /* said below */ }
  throw new ReadError('an answer that cannot be read', response.status)
}

// A list read only in part would have its rest taken for new entries later, so each reader takes all of it or fails.
const tooLong = () => new ReadError('the list is too long', 200)
const notAList = () => new ReadError('an answer that is not a list', 200)

export async function traktList(slug: string): Promise<List> {
  const headers = { 'Content-Type': 'application/json', 'User-Agent': 'Arrmy', 'trakt-api-key': env.TRAKT_CLIENT_ID ?? '', 'trakt-api-version': '2' }
  const list: List = { count: 0, entries: [] }
  for (const [path, key, mediaType] of [['movies', 'movie', 'movie'], ['shows', 'show', 'tv']] as const) {
    for (let page = 1, pages = 1; page <= pages; page++) {
      const response = await request(new URL(`${env.TRAKT_URL}/users/${encodeURIComponent(slug)}/watchlist/${path}/added?page=${page}&limit=250`), headers)
      pages = Number(response.headers.get('x-pagination-page-count')) || 1
      if (pages > MAX_PAGES) throw tooLong()
      const items = await json(response)
      if (!Array.isArray(items)) throw notAList()
      list.count += items.length
      for (const item of items) {
        const ids = item?.[key]?.ids
        if (whole(ids?.tmdb)) list.entries.push({ mediaType, ids: { tmdb: ids.tmdb, tvdb: whole(ids.tvdb) } })
      }
    }
  }
  return list
}

/** The feed's own link is the capability: nothing else is sent, since Plex redirects to where the file lies. */
async function feedPage(url: URL): Promise<any> {
  const headers = { 'User-Agent': 'Arrmy', Accept: 'application/json' }
  let response = await request(url, headers, 'manual')
  if (response.status >= 300) {
    const to = URL.parse(response.headers.get('location') ?? '', url)
    await response.body?.cancel()
    // one hop, and never to a weaker protocol than the feed's (https)
    if (to?.protocol !== url.protocol) throw new ReadError('an unexpected redirect', response.status)
    response = await request(to, headers)
  }
  return json(response)
}

export async function plexFeedList(id: string): Promise<List> {
  const list: List = { count: 0, entries: [] }
  const first = new URL(`${env.PLEX_RSS_URL}/${encodeURIComponent(id)}?format=json`)
  for (let url: URL | null = first, page = 0; url; page++) {
    if (page === MAX_PAGES) throw tooLong()
    const answer: any = await feedPage(url)
    if (!Array.isArray(answer?.items)) throw notAList()
    list.count += answer.items.length
    for (const item of answer.items) {
      if (item?.category === 'movie' || item?.category === 'show') list.entries.push({ mediaType: item.category === 'movie' ? 'movie' : 'tv', ids: guidIds(item.guids) })
    }
    url = null
    if (answer.links?.next) {
      url = URL.parse(String(answer.links.next), first)
      if (url?.origin !== first.origin) throw new ReadError('a next page elsewhere', 200)
      url.searchParams.set('format', 'json')
    }
  }
  return list
}

// an entry's ids do not change, and asking takes a call each
const known = new Map<string, Entry>()

/** The owner's own watchlist, as Seerr reads it (server/api/plextv.ts, getWatchlist). */
export async function plexOwnList(): Promise<List> {
  const get = async (path: string) => (await json(await request(new URL(env.PLEX_DISCOVER_URL + path), {
    Accept: 'application/json', 'X-Plex-Token': env.PLEX_TOKEN ?? '', 'X-Plex-Client-Identifier': 'arrmy', 'X-Plex-Product': 'Arrmy',
  })))?.MediaContainer
  const list: List = { count: 0, entries: [] }
  for (let total = 1; list.count < total;) {
    if (list.count >= MAX_PAGES * 100) throw tooLong()
    const page = await get(`/library/sections/watchlist/all?X-Plex-Container-Start=${list.count}&X-Plex-Container-Size=100`)
    const items: any[] = page?.Metadata ?? page?.Video ?? []
    total = page?.totalSize
    if (typeof total !== 'number' || (!items.length && list.count < total)) throw notAList()
    list.count += items.length
    for (const { ratingKey } of items) {
      if (!/^[\w-]{1,64}$/.test(ratingKey)) continue
      let entry = known.get(ratingKey)
      if (!entry) {
        const detail = await get(`/library/metadata/${ratingKey}`).catch((error) => {
          if ((error as ReadError).status === 404) return null // gone meanwhile
          throw error
        })
        const item = detail?.Metadata?.[0] ?? detail?.Video?.[0]
        if (item?.type !== 'movie' && item?.type !== 'show') continue
        entry = { mediaType: item.type === 'movie' ? 'movie' : 'tv', ids: guidIds(item.Guid?.map((g: any) => g?.id)) }
        if (entry.ids.tmdb || entry.ids.tvdb || entry.ids.imdb) known.set(ratingKey, entry)
      }
      list.entries.push(entry)
    }
  }
  return list
}
