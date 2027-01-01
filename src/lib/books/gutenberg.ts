// Project Gutenberg: free ebooks that are public domain in the US. Asked for an ebook only when LazyLibrarian found nothing.
// Its robots.txt keeps bots off its search, and Gutendex (the search API) often does not answer, so Arrmy reads the catalog
// Gutenberg publishes for this (about 6 MB, once a week) and looks books up in it.
import { gunzipSync } from 'node:zlib'
import { http } from '../apps/http.ts'
import { env } from '../env.ts'
import { type Named, sameBook } from '../requests/bookrules.ts'

const HEADERS = { 'User-Agent': 'Arrmy (self-hosted media requests)' }
const WEEK = 7 * 24 * 60 * 60_000

export type GutenbergBook = { id: string; title: string; author: string | null }

/** The rows of a CSV file: quoted fields may hold commas, doubled quotes and line breaks. */
export function csvRows(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], field = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c !== '"') field += c
      else if (text[i + 1] === '"') field += '"', i++
      else quoted = false
    } else if (c === '"') quoted = true
    else if (c === ',') row.push(field), field = ''
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(field), rows.push(row), row = [], field = ''
    } else field += c
  }
  if (field || row.length) row.push(field), rows.push(row)
  return rows
}

/** "Austen, Jane, 1775-1817; Brock, C. E. [Illustrator]" as "Jane Austen": the first author, without dates or role. */
const firstAuthor = (authors: string) => {
  const [last, first] = (authors.split(';')[0] ?? '').replace(/\[[^\]]*\]/g, '').split(',').map((s) => s.trim())
  return last ? (first && !/\d/.test(first) ? `${first} ${last}` : last) : null
}

/** pg_catalog.csv: Text#, Type, Issued, Title, Language, Authors, ... Only English texts are kept. */
export function catalogBooks(csv: string): GutenbergBook[] {
  const [head, ...rows] = csvRows(csv)
  const at = (name: string) => head!.indexOf(name)
  const id = at('Text#'), type = at('Type'), title = at('Title'), language = at('Language'), authors = at('Authors')
  return rows.filter((r) => r[type] === 'Text' && r[language]!.split(/;\s*/).includes('en') && /^\d+$/.test(r[id]!))
    .map((r) => ({ id: r[id]!, title: r[title]!.replace(/\s+/g, ' ').trim(), author: firstAuthor(r[authors]!) }))
}

let catalog: { books: GutenbergBook[]; at: number } | undefined
export const forgetCatalog = () => { catalog = undefined }

async function books(): Promise<GutenbergBook[]> {
  if (catalog && Date.now() - catalog.at < WEEK) return catalog.books
  const answer = await http('gutenberg', `${env.GUTENBERG_URL}/cache/epub/feeds/pg_catalog.csv.gz`, { headers: HEADERS }, 120_000)
  catalog = { books: catalogBooks(gunzipSync(Buffer.from(await answer.arrayBuffer())).toString('utf8')), at: Date.now() }
  return catalog.books
}

/** The one that is this book, by title and author. A book with no author known is not guessed at. */
export const pickGutenberg = (found: GutenbergBook[], book: Named): GutenbergBook | undefined =>
  book.author ? found.find((f) => f.author && sameBook(f, book)) : undefined

export const findGutenberg = async (book: Named) => pickGutenberg(await books(), book)

export async function gutenbergEpub(id: string): Promise<Buffer> {
  if (!/^\d+$/.test(id)) throw new Error(`Not a Project Gutenberg book id: ${id}`)
  const answer = await http('gutenberg', `${env.GUTENBERG_URL}/cache/epub/${id}/pg${id}-images-3.epub`, { headers: HEADERS }, 60_000)
  const epub = Buffer.from(await answer.arrayBuffer())
  // an epub is a zip; anything else is an error page
  if (epub.subarray(0, 2).toString() !== 'PK') throw new Error(`Project Gutenberg sent no epub for ${id}`)
  return epub
}
