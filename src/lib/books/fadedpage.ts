// FadedPage (fadedpage.com): free ebooks that are public domain in Canada. Asked for an ebook only when LazyLibrarian found nothing.
// shortcut: its robots.txt asks bots to keep off csearc2.php, the search its own page calls; the Admin chose to search it anyway
// (2026-12-31). Arrmy asks once per book per search backoff, so a few calls a day; drop this if the site objects.
import { http } from '../apps/http.ts'
import { env } from '../env.ts'
import { type Named, sameBook } from '../requests/bookrules.ts'

const HEADERS = { 'User-Agent': 'Arrmy (self-hosted media requests)' }

export type FadedBook = { pid: string; title: string; author: string | null }
type Row = { pid: string; title: string; lang: string; authors?: { type: string; realname: string }[] }

/** "Blyton, Enid" as "Enid Blyton". */
const firstLast = (name: string) => name.split(/,\s*/).reverse().join(' ')

/** Its own title search: what the title starts with, before a colon or bracket, finds the series' "(Famous Five #1)" too. */
export async function searchFadedPage(title: string): Promise<FadedBook[]> {
  const term = title.split(/[:([]/)[0]!.trim()
  if (!term) return []
  const answer = await http('fadedpage', `${env.FADEDPAGE_URL}/csearc2.php`, {
    method: 'POST', headers: { ...HEADERS, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ title: term, sort: 'title' }),
  }, 20_000)
  const { rows } = await answer.json() as { rows: Row[] }
  return rows.filter((r) => r.lang === 'en').map((r) => {
    const author = r.authors?.find((a) => a.type === 'author')?.realname
    return { pid: r.pid, title: r.title, author: author ? firstLast(author) : null }
  })
}

/** The one that is this book, by title and author. A book with no author known is not guessed at. */
export const pickFadedPage = (found: FadedBook[], book: Named): FadedBook | undefined =>
  book.author ? found.find((f) => f.author && sameBook(f, book)) : undefined

export async function fadedPageEpub(pid: string): Promise<Buffer> {
  if (!/^\d+$/.test(pid)) throw new Error(`Not a FadedPage book id: ${pid}`)
  // link.php sends a visitor without the book page's session back to that page
  const page = await http('fadedpage', `${env.FADEDPAGE_URL}/showbook.php?pid=${pid}`, { headers: HEADERS }, 30_000)
  await page.arrayBuffer()
  const cookie = page.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
  const answer = await http('fadedpage', `${env.FADEDPAGE_URL}/link.php?file=${pid}.epub`, { headers: { ...HEADERS, Cookie: cookie } }, 60_000)
  const epub = Buffer.from(await answer.arrayBuffer())
  // an epub is a zip; anything else is an error page
  if (epub.subarray(0, 2).toString() !== 'PK') throw new Error(`FadedPage sent no epub for ${pid}`)
  return epub
}
