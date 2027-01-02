// What can be asked for: one book, the books of a series, or those of an author.
import { isOut, sameBook, wellKnown, worthAsking, type Work } from '../requests/bookrules.ts'
import type { Scope } from '../requests/rules.ts'
import { type FoundSeries, searchSeries, seriesBooks } from './hardcover.ts'
import { authorName, searchAuthors, work, worksByName, worksByTitle, worksOfAuthor } from './openlibrary.ts'

/** ticked: part of the choice unless someone unticks it. Stories between two books of a series and an author's obscure works start unticked. */
export type GroupBook = Pick<Work, 'workId' | 'title' | 'author' | 'year' | 'poster'> & { position: number | null; releasesOn: string | null; ticked: boolean }
/** unmatched: books of the series OpenLibrary does not have, so they cannot be requested. */
export type Group = { title: string; books: GroupBook[]; unmatched: string[] }

const fromWork = (w: Work): GroupBook => ({
  workId: w.workId, title: w.title, author: w.author, year: w.year, poster: w.poster, position: null, ticked: true,
  releasesOn: w.year && w.year > new Date().getFullYear() ? `${w.year}-01-01` : null,
})

async function author(id: number): Promise<Group | undefined> {
  const [name, works] = await Promise.all([authorName(id), worksOfAuthor(id)])
  const books = worthAsking(works, id, new Date().getFullYear())
  return name ? { title: `Everything by ${name}`, books: books.map((w) => ({ ...fromWork(w), ticked: wellKnown(w, books) })), unmatched: [] } : undefined
}

async function series(id: number): Promise<Group | undefined> {
  const found = await seriesBooks(id)
  if (!found) return
  const known = found.author ? await worksByName(found.author) : []
  const group: Group = { title: `${found.name} (series)`, books: [], unmatched: [] }
  // OpenLibrary is asked for 3 books at a time: one after the other, a long series without a known author took minutes
  const matches: (Work | undefined)[] = []
  for (let i = 0; i < found.books.length; i += 3) {
    matches.push(...await Promise.all(found.books.slice(i, i + 3).map(async ({ title }) => {
      const book = { title, author: found.author }
      return known.find((w) => sameBook(w, book)) ?? (await worksByTitle(title, found.author)).find((w) => sameBook(w, book))
    })))
  }
  for (const [i, { title, position, releasesOn }] of found.books.entries()) {
    const match = matches[i]
    if (!match) group.unmatched.push(title)
    else if (!group.books.some((b) => b.workId === match.workId)) {
      group.books.push({ ...fromWork(match), position, releasesOn: isOut(releasesOn, Date.now()) ? null : releasesOn, ticked: Number.isInteger(position) })
    }
  }
  return group
}

const one = async (id: number): Promise<Group | undefined> => {
  const found = await work(id)
  return found && { title: found.title, books: [fromWork(found)], unmatched: [] }
}

const KEEP = 10 * 60_000
const kept = new Map<string, { at: number; group: Group }>()

/** Undefined when it is not known. Kept for ten minutes: the list is asked for again when someone presses Request. */
export async function bookGroup(scope: Scope, id: number): Promise<Group | undefined> {
  const now = Date.now(), key = `${scope}${id}`
  for (const [k, { at }] of kept) if (now - at > KEEP) kept.delete(k)
  const before = kept.get(key)?.group
  if (before) return before
  const group = await { title: one, series, author }[scope](id)
  if (group) kept.set(key, { at: now, group })
  return group
}

/** The authors and series a search term could mean. One that cannot be asked is left out. */
export async function findGroups(term: string): Promise<{ authors: Awaited<ReturnType<typeof searchAuthors>>; series: FoundSeries[] }> {
  const none = (error: Error) => { console.error(`[books] ${error.message}`); return [] }
  const [authors, found] = await Promise.all([searchAuthors(term).catch(none), searchSeries(term).catch(none)])
  return { authors, series: found }
}
