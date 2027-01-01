// Which books are the same, and which of an author's works are worth asking for. Without I/O.

export type Named = { title: string; author: string | null }

export const words = (text: string) =>
  text.toLowerCase().normalize('NFKD').replace(/\p{M}|['’‘]/gu, '').replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

export const plain = (title: string) => words(title).replace(/^(the|an?) (?=.)/, '')

function forms(title: string) {
  const bare = title.replace(/\(.*?\)|\[.*?\]/g, ' ')
  const [first = '', ...rest] = bare.split(/[:;]| [-–—] /)
  return { whole: plain(bare) || plain(title), first: plain(first), rest: rest.map(plain), parts: rest }
}

// What follows a title without making it another book: "A Novel", "Mistborn, Book 1", "Unabridged"
const FILLER = /^\s*an? |\b(unabridged|book|volume|vol|series|saga|trilogy|novel|edition)\b|\d/i

/** Each part after the title says nothing. "04: Up the Faraway Tree" names another book: the title before it was its series. */
const onlyFiller = (parts: string[], name?: string) => parts.length > 0 && parts.every((p) => FILLER.test(p) || (!!name && words(p).split(' ').includes(name)))

export const surname = (author: string | null) => (author ? words(author).split(' ').filter((w) => !/^(jr|sr|ii|iii)$/.test(w)).pop() : undefined)

/**
 * Whether what a library has is this book. Its titles come from file tags, so "Mistborn: The Final Empire" and "The Final
 * Empire (Unabridged)" are The Final Empire; "Dune Messiah" is not Dune. The author only counts when both are known.
 */
export function sameBook(have: Named, book: Named): boolean {
  const a = forms(have.title), b = forms(book.title), name = surname(book.author)
  if (!a.whole || !b.whole) return false
  const title = a.whole === b.whole || a.rest.includes(b.whole) || (a.first === b.whole && onlyFiller(a.parts, name)) || (b.first === a.whole && onlyFiller(b.parts, name))
  return title && (!have.author || !name || words(have.author).split(' ').includes(name))
}

/** The titles a release or file of this book may go by. What follows the colon only goes when it says nothing: "Mistborn: The Final Empire" is not "Mistborn". */
export function titlesOf({ title }: Named): string[] {
  const { whole, first, parts } = forms(title)
  return [whole, ...(onlyFiller(parts) ? [first] : [])].filter(Boolean)
}

/**
 * The book a release is named after, out of a Request's books: the longest of their titles in its name. LazyLibrarian matches
 * loosely, and takes "Secret seven #15Fun for the Secret Seven" for The Secret Seven.
 */
export function namedIn<T extends Named>(release: string, books: T[]): T | undefined {
  const name = ` ${words(release.replace(/(\d)(?=\p{L})/gu, '$1 '))} `
  return books.map((book) => ({ book, title: plain(book.title) })).filter(({ title }) => title && name.includes(` ${title} `))
    .sort((a, b) => b.title.length - a.title.length)[0]?.book
}

// --- OpenLibrary's lists

export type Work = {
  workId: number; title: string; author: string | null; authorIds: number[]; year: number | null; poster: string | null; editions: number
}

/** Books about a book. */
const SPINOFF = /\b(summary of|summary and analysis|study guide|sparknotes|cliffs ?notes|workbook|bookcaps)\b/i
/** Several books in one, or a piece of one. */
const NOT_ONE_BOOK = new RegExp([
  /\b(box(ed)? ?set|collection set|omnibus|sampler|untitled|adaptation|graphic novel)\b/, /\b\d+ books?\b/, /\bbooks? \d+ ?[-–&]/, / \/ /,
  /\d ?\/ ?[\d?]/, /[[(]\d+ of \d+[\])]/, /\bpart (one|two|three|four|five|[ivx]+|\d+)\b/, /\b\d+ volumes\b/, /\b(complete|minor|selected) (works|novels)\b/,
  /\b(colou?ring book|penguin readers|learn (french|spanish|german|italian|english))\b/, /\b(illustrated|annotated)\W*$/, /^(novels|works)\b/,
].map((r) => r.source).join('|'), 'i')

export const notSpinoffs = (works: Work[]) => works.filter((w) => !SPINOFF.test(w.title) && !SPINOFF.test(w.author ?? ''))

/**
 * An author's own books out of everything OpenLibrary files under the name: no anthologies, box sets, parts, reprints under
 * another number, or entries with a single edition, which are mostly mistakes. New books have one edition too, so those stay.
 */
export function worthAsking(works: Work[], authorId: number, thisYear: number): Work[] {
  const seen = new Set<string>()
  return notSpinoffs(works).filter((w) => {
    const good = w.authorIds[0] === authorId && w.authorIds.length <= 3 && !NOT_ONE_BOOK.test(w.title) && (w.editions > 1 || (w.year ?? 0) >= thisYear - 1)
    if (!good) return false
    const title = plain(w.title)
    return title && !seen.has(title) && !!seen.add(title)
  })
}

/** Whether a work starts ticked: an entry with a tiny part of the editions of the author's best-known book is mostly letters, extracts or a mistake. */
export const wellKnown = (w: Work, all: Work[]) => w.editions * 200 >= Math.max(...all.map((x) => x.editions))

/** What LazyLibrarian says of a finished download it could not file, as opposed to one that failed, or whose contents it turned down. */
export const notMatched = (reason: string) => /^(matching|destination|metadata): /i.test(reason)

/** releasesOn: a date, or null when it is out or nobody knows. */
export const isOut = (releasesOn: string | null, now: number) => !releasesOn || Date.parse(releasesOn) <= now
