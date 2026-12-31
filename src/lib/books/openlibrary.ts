// OpenLibrary, asked directly: LazyLibrarian's own book search takes minutes and freezes it. The same work ids work in both.
import { body, http } from '../apps/http.ts'
import { env } from '../env.ts'
import type { Work } from '../requests/bookrules.ts'

const get = async <T>(path: string, params?: Record<string, string>): Promise<T> =>
  body<T>(await http('openlibrary', `${env.OPENLIBRARY_URL}${path}${params ? `?${new URLSearchParams(params)}` : ''}`,
    { headers: { 'User-Agent': 'Arrmy (self-hosted media requests)' } }, 20_000))

const numberIn = (key: string) => Number(/OL(\d+)[AW]$/.exec(key)?.[1])

/** LazyLibrarian's BookID. */
export const workKey = (workId: number) => `OL${workId}W`

async function works(q: string, limit: number): Promise<Work[]> {
  const { docs } = await get<{ docs: any[] }>('/search.json', { q, limit: String(limit), fields: 'key,title,author_key,author_name,cover_i,first_publish_year,edition_count' })
  return docs.filter((d) => numberIn(d.key) && d.title).map((d) => ({
    workId: numberIn(d.key), title: d.title, author: d.author_name?.[0] ?? null, authorIds: (d.author_key ?? []).map(numberIn),
    year: d.first_publish_year ?? null, poster: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-M.jpg` : null, editions: d.edition_count ?? 0,
  }))
}

const ENGLISH = 'language:eng'
/** Words only: the search has a query language, in which a title's colon or a NOT means something. */
const safe = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}']+/gu, ' ').trim()

/** OpenLibrary matches initials only as they are written on its record, "J.R.R." or "J. R. R.", so both are asked for. */
function byAuthor(name: string) {
  const apart = safe(name)
  const joined = apart.replace(/(?<!\S)\p{L}(?: \p{L}(?!\S))+/gu, (initials) => `${initials.replaceAll(' ', '.')}.`)
  return `author:("${apart}" OR "${joined}")`
}

export const searchWorks = async (term: string) => (safe(term) ? works(`${safe(term)} ${ENGLISH}`, 30) : [])
export const work = async (workId: number): Promise<Work | undefined> => (await works(`key:"/works/${workKey(workId)}"`, 1))[0]
export const worksOfAuthor = (authorId: number) => works(`author_key:OL${authorId}A ${ENGLISH}`, 500)
export const worksByName = (author: string) => works(`${byAuthor(author)} ${ENGLISH}`, 500)
/** Any language: a book that is not out yet has none. */
export const worksByTitle = (title: string, author: string | null) => works(`title:"${safe(title)}"${author ? ` ${byAuthor(author)}` : ''}`, 5)

export async function searchAuthors(term: string): Promise<{ id: number; name: string; works: number }[]> {
  if (!safe(term)) return []
  const { docs } = await get<{ docs: any[] }>('/search/authors.json', { q: safe(term), limit: '5' })
  return docs.filter((a) => numberIn(a.key) && a.work_count > 0).map((a) => ({ id: numberIn(a.key), name: a.name, works: a.work_count }))
}
export const authorName = async (authorId: number) => (await get<{ name?: string }>(`/authors/OL${authorId}A.json`)).name
