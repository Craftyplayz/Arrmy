// Hardcover knows which books are in a series and in which order; OpenLibrary does not.
import { body, http } from '../apps/http.ts'
import { env } from '../env.ts'

async function ask<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  const answer = await body<{ data?: T; errors?: { message: string }[] }>(await http('hardcover', env.HARDCOVER_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${(env.HARDCOVER_TOKEN ?? '').replace(/^Bearer\s+/i, '')}` }, // their page shows it with Bearer in front
    body: JSON.stringify({ query, variables }),
  }))
  if (!answer?.data) throw new Error(`hardcover: ${answer?.errors?.map((e) => e.message).join('; ').slice(0, 300) || 'no data'}`)
  return answer.data
}

export type FoundSeries = { id: number; name: string; author: string | null; books: number }

export async function searchSeries(term: string): Promise<FoundSeries[]> {
  if (!env.HARDCOVER_TOKEN) return []
  const { search } = await ask<{ search: { ids: (number | string)[] | null } }>('query ($q: String!) { search(query: $q, query_type: "Series", per_page: 5) { ids } }', { q: term })
  const ids = (search.ids ?? []).map(Number)
  if (!ids.length) return []
  const { series } = await ask<{ series: any[] }>('query ($ids: [Int!]) { series(where: {id: {_in: $ids}}) { id name books_count author { name } } }', { ids })
  return ids.flatMap((id) => series.filter((s) => s.id === id)).map((s) => ({ id: s.id, name: s.name, author: s.author?.name ?? null, books: s.books_count }))
}

export type SeriesBook = { position: number; title: string; releasesOn: string | null }

// Hardcover often files a box set under book 1 without marking it a compilation, and it outranks the book itself
export const BOX_SET = /\b(collection|omnibus|box(ed)? ?set|boxset|anthology|trilogy|\w+ (books|stories|novels|titles) in one|complete series)\b|\bx\s?\d+\b/i

/** Its books in order: one per position, no merged duplicates, parts, compilations or box sets (as Hardcover's own guide does it). */
export async function seriesBooks(id: number): Promise<{ name: string; author: string | null; books: SeriesBook[] } | undefined> {
  if (!env.HARDCOVER_TOKEN) return
  const { series: [found] } = await ask<{ series: any[] }>(`query ($id: Int!) { series(where: {id: {_eq: $id}}) { name author { name } book_series(
    order_by: [{position: asc}, {book: {users_count: desc}}],
    where: {position: {_is_null: false}, compilation: {_eq: false}, book: {canonical_id: {_is_null: true}, is_partial_book: {_eq: false}}}
  ) { position book { title release_date } } } }`, { id })
  if (!found) return
  // the most read book at each position, once box sets are out: distinct_on in the query would pick before they are
  const books = new Map<number, SeriesBook>()
  for (const b of found.book_series) {
    const position = Number(b.position)
    if (!books.has(position) && !BOX_SET.test(b.book.title)) books.set(position, { position, title: b.book.title, releasesOn: b.book.release_date ?? null })
  }
  // 200: no real series is longer, and each book costs an OpenLibrary lookup
  return { name: found.name, author: found.author?.name ?? null, books: [...books.values()].slice(0, 200) }
}
