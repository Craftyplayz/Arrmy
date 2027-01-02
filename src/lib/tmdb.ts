// TMDB, for Discover and the movie and TV title pages. Asked from the server only, and only at one fixed host.
import { body, http, HttpError } from './apps/http.ts'
import { db } from './db.ts'
import { env } from './env.ts'
import { getRequest, type RequestStatus } from './requests/index.ts'

export type Kind = 'movie' | 'tv'
/** id is the one the title page goes by: TMDB's of a movie, TVDB's of a show. */
export type Item = { mediaType: Kind; id: number; title: string; year: number | null; poster: string | null }
export type Tagged = Item & { request: { id: number; status: RequestStatus; percent: number | null } | null }
/** id: TMDB's, which the person's page goes by. Null when TMDB gives none, so the name is no link. */
export type Person = { id: number | null; name: string; role: string; photo: string | null }
export type Fact = [name: string, value: string]
// the country whose release dates and streaming services are shown, as the language above
const REGION = 'GB'

export const LAST_PAGE = 50
// ids and genre names do not change: a day. The main page alone asks for about 100 of them.
const TTL = 15 * 60_000, DAY = 24 * 60 * 60_000, MAX_CACHED = 2000
const cache = new Map<string, { at: number; fetched: number; answer: Promise<any> }>()

export const hasKey = () => !!env.TMDB_API_KEY

function get(path: string, query: Record<string, string> = {}, ttl = TTL): Promise<any> {
  const url = `https://api.themoviedb.org/3${path}?${new URLSearchParams({ language: 'en-GB', ...query })}`
  const hit = cache.get(url)
  if (hit && Date.now() - hit.at < ttl) return hit.answer
  const answer = http('TMDB', `${url}&api_key=${encodeURIComponent(env.TMDB_API_KEY ?? '')}`, {}, 10_000).then((r) => body<any>(r))
  if (hit && Date.now() - hit.fetched < Math.max(DAY, ttl * 2)) {
    // An answer that is too old is given once more while the new one is fetched, so nobody waits for TMDB but the first
    // visitor after a start. It counts as fresh for a minute, so the others in that time do not fetch as well.
    // Not one from days ago: after a quiet week the shelves would show last week's Popular, so that visitor waits.
    hit.at = Date.now() - ttl + 60_000
    answer.then(() => cache.delete(url) && cache.set(url, { at: Date.now(), fetched: Date.now(), answer }), () => {})
    return hit.answer
  }
  cache.delete(url)
  cache.set(url, { at: Date.now(), fetched: Date.now(), answer })
  // the oldest goes first
  if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value!)
  answer.catch(() => cache.delete(url))
  return answer
}

const image = (size: string, path: unknown) =>
  (typeof path === 'string' && /^\/[\w-]+\.(jpg|png)$/.test(path) ? `https://image.tmdb.org/t/p/${size}${path}` : null)

const whole = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) > 0

/** A show is dropped when TMDB knows no TVDB id for it, since it could not be requested. */
async function items(of: Kind, results: any[] = []): Promise<Item[]> {
  const found = await Promise.all(results.map(async (x): Promise<Item | null> => {
    if (!whole(x?.id)) return null
    // a person's credits mix movies and shows, and say which each is
    const mediaType: Kind = x.media_type === 'movie' || x.media_type === 'tv' ? x.media_type : of
    const id = mediaType === 'movie' ? x.id : (await get(`/tv/${x.id}/external_ids`, {}, DAY).catch(() => null))?.tvdb_id
    const year = Number(String(x.release_date ?? x.first_air_date ?? '').slice(0, 4)) || null
    return whole(id) ? { mediaType, id, title: String(x.title ?? x.name ?? ''), year, poster: image('w342', x.poster_path) } : null
  }))
  return found.filter((i) => i !== null)
}

export const trending = async (type: Kind) => items(type, (await get(`/trending/${type}/week`)).results)
export const upcoming = async (type: Kind) => items(type, (await get(type === 'movie' ? '/movie/upcoming' : '/tv/on_the_air')).results)

/** TMDB's popularity of the shows a search finds, by TMDB id: Sonarr's lookup gives none, Radarr's does. */
export const tvPopularity = async (term: string): Promise<Map<number, number>> =>
  new Map(((await get('/search/tv', { query: term })).results ?? []).map((x: any) => [x.id, x.popularity]))

export const genres = async (type: Kind): Promise<{ id: number; name: string }[]> => (await get(`/genre/${type}/list`, {}, DAY)).genres

export const popular = async (type: Kind) => items(type, (await get(`/${type}/popular`)).results)

/** The studios the main page offers, by TMDB's company id. */
export const STUDIOS: [id: number, name: string][] = [
  [2, 'Disney'], [3, 'Pixar'], [420, 'Marvel Studios'], [174, 'Warner Bros.'], [33, 'Universal'], [4, 'Paramount'],
  [5, 'Columbia'], [127928, '20th Century Studios'], [41077, 'A24'], [10342, 'Studio Ghibli'], [521, 'DreamWorks'], [1632, 'Lionsgate'],
]

async function listed(type: Kind, name: string, query: Record<string, string>, page: number) {
  const at = whole(page) && page <= LAST_PAGE ? page : 1
  const found = await get(`/discover/${type}`, { ...query, page: String(at) })
  return { name, page: at, more: at < Math.min(found.total_pages, LAST_PAGE), items: await items(type, found.results) }
}

/** Undefined for a genre TMDB does not list. */
export async function byGenre(type: Kind, genre: number, page: number) {
  const known = (await genres(type)).find((g) => g.id === genre)
  return known && listed(type, known.name, { with_genres: String(known.id) }, page)
}

/** A studio's movies. Undefined for a studio that is not in STUDIOS. */
export async function byStudio(studio: number, page: number) {
  const known = STUDIOS.find(([id]) => id === studio)
  return known && listed('movie', known[1], { with_companies: String(studio) }, page)
}

/** Every genre with a picture from one of its best known titles, no picture twice. A genre TMDB gives no picture for has none. */
export async function genreTiles(type: Kind): Promise<{ id: number; name: string; picture: string | null }[]> {
  const list = await genres(type)
  const found = await Promise.all(list.map((g) => get(`/discover/${type}`, { with_genres: String(g.id), page: '1' }).catch(() => null)))
  const used = new Set<string>()
  return list.map((g, i) => {
    const picture = (found[i]?.results ?? []).map((x: any) => image('w780', x?.backdrop_path)).find((p: string | null) => p && !used.has(p)) ?? null
    if (picture) used.add(picture)
    return { id: g.id, name: g.name, picture }
  })
}

const person = (p: any, role: unknown): Person => ({ id: whole(p?.id) ? p.id : null, name: String(p?.name ?? ''), role: String(role ?? ''), photo: image('w185', p?.profile_path) })
const day = (date: unknown) => {
  const at = Date.parse(String(date ?? ''))
  return Number.isNaN(at) ? '' : new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
}
const dollars = (n: unknown) => (whole(n) ? new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n) : '')
const names = (list: unknown, key = 'name') => (Array.isArray(list) ? list.map((x) => x?.[key]).filter((n) => typeof n === 'string' && n).join(', ') : '')
function language(code: unknown) {
  try { return new Intl.DisplayNames(['en-GB'], { type: 'language' }).of(String(code)) ?? '' } catch { return '' }
}
const RELEASES: Record<number, string> = { 3: 'In cinemas', 4: 'Digital', 5: 'Physical' }

/** The side list of a title page. A fact TMDB does not know is left out. */
function facts(type: Kind, x: any): Fact[] {
  const dates = x.release_dates?.results ?? []
  const local: any[] = (dates.find((r: any) => r.iso_3166_1 === REGION) ?? dates.find((r: any) => r.iso_3166_1 === 'US'))?.release_dates ?? []
  const released = Object.entries(RELEASES).map(([kind, name]): Fact => [name, day(local.find((d) => d.type === Number(kind))?.release_date)]).filter(([, value]) => value)
  const all: Fact[] = [
    ['TMDB score', x.vote_count > 0 && Number.isFinite(x.vote_average) ? `${Math.round(x.vote_average * 10)}%` : ''],
    ['Status', typeof x.status === 'string' ? x.status : ''],
    ...(type === 'tv' ? [['First aired', day(x.first_air_date)], ['Next episode', day(x.next_episode_to_air?.air_date)]] as Fact[]
      : released.length ? released : [['Released', day(x.release_date)] as Fact]),
    ['Revenue', dollars(x.revenue)],
    ['Budget', dollars(x.budget)],
    ['Original language', language(x.original_language)],
    ['Production country', names(x.production_countries)],
    type === 'tv' ? ['Network', names(x.networks)] : ['Studio', names(x.production_companies?.slice(0, 2))],
    ['Streaming on', names(x['watch/providers']?.results?.[REGION]?.flatrate, 'provider_name')],
  ]
  return all.filter(([, value]) => value)
}

const CREW = ['Director', 'Screenplay', 'Writer', 'Story']

/** What the title page adds to what Radarr and Sonarr say. id: as in Item. */
export async function details(type: Kind, id: number): Promise<{ cast: Person[]; crew: Person[]; facts: Fact[]; trailer: string | null; similar: Item[]; collection: number | null } | undefined> {
  if (!whole(id)) return
  const tmdbId = type === 'movie' ? id : (await get(`/find/${id}`, { external_source: 'tvdb_id' }, DAY)).tv_results?.[0]?.id
  if (!whole(tmdbId)) return
  const credits = type === 'movie' ? 'credits' : 'aggregate_credits'
  const x = await get(`/${type}/${tmdbId}`, { append_to_response: `${credits},videos,recommendations,watch/providers${type === 'movie' ? ',release_dates' : ''}` })
  const trailers = (x.videos?.results ?? []).filter((v: any) => v.site === 'YouTube' && v.type === 'Trailer' && /^[\w-]{6,20}$/.test(v.key))
  const trailer = trailers.find((v: any) => v.official) ?? trailers[0]
  return {
    cast: (x[credits]?.cast ?? []).slice(0, 12).map((p: any) => person(p, p.character ?? p.roles?.[0]?.character)),
    // a show's makers are its creators; a movie's are sorted as CREW is
    crew: type === 'tv' ? (x.created_by ?? []).map((p: any) => person(p, 'Creator'))
      : CREW.flatMap((job) => (x.credits?.crew ?? []).filter((p: any) => p.job === job).map((p: any) => person(p, job))).slice(0, 6),
    facts: facts(type, x),
    trailer: trailer ? `https://www.youtube.com/watch?v=${trailer.key}` : null,
    similar: await items(type, x.recommendations?.results?.slice(0, 12)),
    collection: whole(x.belongs_to_collection?.id) ? x.belongs_to_collection.id : null,
  }
}

/** A franchise of movies, oldest first. A film with no date yet is not out, so it goes last. */
export async function collection(id: number): Promise<{ name: string; films: Item[] } | undefined> {
  if (!whole(id)) return
  const x = await get(`/collection/${id}`)
  const when = (p: any) => String(p?.release_date || '9999')
  return { name: String(x.name ?? ''), films: await items('movie', [...(x.parts ?? [])].sort((a, b) => when(a).localeCompare(when(b)))) }
}

const MOST = 30

/** Someone of the cast or crew, with the movies and shows they were part of, the best known first. Undefined: TMDB knows nobody by this id. */
export async function credits(id: number): Promise<{ name: string; photo: string | null; known: string; about: string; acted: Item[]; made: Item[] } | undefined> {
  if (!whole(id)) return
  const x = await get(`/person/${id}`, { append_to_response: 'combined_credits' }).catch((error) => {
    if (error instanceof HttpError && error.status === 404) return undefined
    throw error
  })
  if (!x) return
  // one card a title, however many jobs or roles the person had in it
  const best = (list: any[] = []) => {
    const seen = new Set<string>()
    return [...list].sort((a, b) => (b?.vote_count ?? 0) - (a?.vote_count ?? 0))
      .filter((c) => { const key = `${c?.media_type}${c?.id}`; return !seen.has(key) && !!seen.add(key) }).slice(0, MOST)
  }
  const [acted, made] = await Promise.all([items('movie', best(x.combined_credits?.cast)), items('movie', best(x.combined_credits?.crew))])
  return { name: String(x.name ?? ''), photo: image('w185', x.profile_path), known: String(x.known_for_department ?? ''), about: String(x.biography ?? '').split('\n')[0], acted, made }
}

export const requestedWords = (done: number, failed: number) =>
  `Requested ${done} ${done === 1 ? 'film' : 'films'}.${failed ? ` ${failed} could not be requested.` : ''}`

/** The same tag search results carry: the title's Request, if it has one. */
export function tagged(list: Item[]): Tagged[] {
  const row = db().prepare("SELECT id FROM requests WHERE media_type = ? AND scope = 'title' AND external_id = ?")
  return list.map((item) => {
    const found = row.get(item.mediaType, item.id) as { id: number } | undefined
    const request = found && getRequest(found.id)
    return { ...item, request: request ? { id: request.id, status: request.status, percent: request.percent } : null }
  })
}

/** The id a Request goes by (TMDB of a movie, TVDB of a show), from whichever ids a watchlist entry carries. Null: none can be found. */
export async function externalId(type: Kind, ids: { tmdb?: number; tvdb?: number; imdb?: string }): Promise<number | null> {
  const own = type === 'movie' ? ids.tmdb : ids.tvdb
  if (own) return own
  if (!hasKey()) return null
  const ask = (path: string, query?: Record<string, string>) => get(path, query).catch((error) => {
    if (error instanceof HttpError && error.status === 404) return null
    throw error
  })
  let tmdbId = ids.tmdb
  for (const [id, source] of [[ids.imdb, 'imdb_id'], [ids.tvdb, 'tvdb_id']] as const) {
    if (!tmdbId && id) tmdbId = (await ask(`/find/${encodeURIComponent(id)}`, { external_source: source }))?.[`${type}_results`]?.[0]?.id
  }
  if (!whole(tmdbId)) return null
  if (type === 'movie') return tmdbId
  const tvdbId = (await ask(`/tv/${tmdbId}/external_ids`))?.tvdb_id
  return whole(tvdbId) ? tvdbId : null
}
