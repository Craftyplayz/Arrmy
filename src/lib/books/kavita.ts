// Whether Kavita has a book. Reads only; its library and users are looked after in src/lib/apps/kavita.ts.
import { body, http, HttpError } from '../apps/http.ts'
import { env } from '../env.ts'
import { type Named, sameBook } from '../requests/bookrules.ts'
import { adminLogin } from '../wiring/settings.ts'

let key: string | undefined

async function signIn(): Promise<string> {
  const user = await body<{ apiKey?: string | null; authKeys?: { name: string | null; key: string | null }[] }>(await http('kavita', `${env.KAVITA_URL}/api/Account/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(adminLogin()),
  }))
  const found = user?.apiKey || user?.authKeys?.find((k) => k.name === 'opds')?.key
  if (!found) throw new Error('kavita login: the answer holds no key')
  return found
}

async function get<T>(path: string): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    key ??= await signIn()
    try {
      return await body<T>(await http('kavita', env.KAVITA_URL + path, { headers: { 'x-api-key': key } }))
    } catch (error) {
      if (attempt || !(error instanceof HttpError) || error.status !== 401) throw error
      key = undefined // rotated, or Kavita was set up again
    }
  }
}

type Found = {
  series?: { name: string }[]
  chapters?: { titleName?: string | null; writers?: { name: string }[] }[]
  files?: { filePath: string }[]
}

/** Kavita names a series after the epub's series, or its title when it has none, so its chapters and file names say more. */
export async function kavitaHas(book: Named): Promise<boolean> {
  // it looks for these very characters, and an apostrophe can be written in two ways
  const term = book.title.split(/[^\p{L}\p{N} ]+/u).map((t) => t.trim()).sort((a, b) => b.length - a.length)[0]
  if (!term) return false
  const { series = [], chapters = [], files = [] } = (await get<Found>(`/api/Search/search?${new URLSearchParams({ queryString: term, includeChapterAndFiles: 'true' })}`)) ?? {}
  const books = [
    ...chapters.flatMap((c) => (c.titleName ? [{ title: c.titleName, author: c.writers?.map((w) => w.name).join(' ') || null }] : [])),
    ...files.map(({ filePath }) => ({ title: filePath.split('/').at(-1)!.replace(/\.\w+$/, ''), author: filePath })),
  ]
  return (books.length ? books : series.map((s) => ({ title: s.name, author: null }))).some((b) => sameBook(b, book))
}
