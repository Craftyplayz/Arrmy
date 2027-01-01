// Editions, without I/O: which releases and files are this book, who reads them, and which one is best.
import { type Named, plain, sameBook, surname, titlesOf, words } from './bookrules.ts'
import type { Release } from './rules.ts'

/** The book an Edition is of. series: only known when the Request is for one. */
export type Wanted = Named & { position: number | null; series: string | null }

// --- Narrators

const names = (text: string) => text.split(/\s*(?:[,&;/]|\band\b|\bwith\b)\s*/i).map((n) => n.replace(/\(.*?\)|\[.*?\]/g, ' ').replace(/\s+/g, ' ').replace(/^[\s.:-]+|[\s:-]+$/g, '')).filter(Boolean)
/** The same for every spelling and order of the same people: "R.C. Bray" is "r c bray". */
export const narratorKey = (text: string) => names(text).map(words).sort().join('+')

/** A narrator as a source wrote it, or null when it names nobody. */
export function narratorIn(text: string | undefined): string | null {
  const found = names(text ?? '')
  const real = found.every((n) => /^[\p{L}\p{M}.'’ -]{2,60}$/u.test(n) && !/^(various|unknown|unabridged|n ?a|full cast|author|none|tba)\b/.test(words(n)))
  const joined = found.join(', ')
  return found.length && real && joined.length <= 100 ? joined : null
}

/**
 * A release's narrator for this book. Some give their tags instead, "Author, The Old Man, the Sea, Narrator": one with a piece
 * of the title in it loses those and the author. The author alone stays, as many read their own books.
 */
function narratorFor(narrator: string | null, { title, author }: Wanted): string | null {
  const parts = names(narrator ?? ''), by = words(author ?? '')
  const fromTitle = (n: string) => words(n) !== by && contains(words(title), words(n))
  if (!parts.some(fromTitle)) return narrator
  return parts.filter((n) => !fromTitle(n) && words(n) !== by).join(', ') || null
}

const spaced = (name: string) => (/\s/.test(name) ? name : name.replace(/[._]+/g, ' ')).replace(/_/g, ' ')
const READ_BY = /\b(?:read|narrated|performed)\s+by:?\s+(.+?)(?=\s+[-–—]\s|\s*[()[\]{}|]|\s+(?:unabridged|abridged|m4b|mp3|\d)|$)/i
/** Who reads a release, from its name alone. */
export const narratorOfName = (name: string) => narratorIn(READ_BY.exec(spaced(name))?.[1] ?? /\{([^}]+)\}/.exec(name)?.[1])

/** Whether a library's copy, with these narrators, is this Edition. */
export function sameNarrator(have: string | null, wanted: string): boolean {
  const had = new Set(narratorKey(have ?? '').split('+'))
  return narratorKey(wanted).split('+').every((n) => had.has(n))
}

/** The narrators there are releases of, each once in its commonest spelling. */
export function narratorsIn(releases: { narrator: string | null }[]): string[] {
  const found = new Map<string, Map<string, number>>()
  for (const { narrator } of releases) {
    if (!narrator) continue
    const spellings = found.get(narratorKey(narrator)) ?? new Map<string, number>()
    found.set(narratorKey(narrator), spellings.set(narrator, (spellings.get(narrator) ?? 0) + 1))
  }
  return [...found.values()].map((s) => [...s].sort((a, b) => b[1] - a[1])[0]![0]).sort((a, b) => a.localeCompare(b))
}

// --- Which book a name means

const NUMBERED = /(?:#|\b(?:book|bk|vol(?:ume)?)\.?)\s*(\d+(?:\.\d+)?)\b/i
/** Words that say how a release was made, not what it is. */
const TAGS = /\b(unabridged|audio ?books?|m4b|mp3|m4a|flac|opus|ogg|aac|\d+ ?k(bps|bits?|b)?|vbr|cbr|retail|english|eng|(19|20)\d\d)\b/g
const PART = /\b(part|pt|chapters?|ch|cd|dis[ck]|track) ?\d+( of \d+)?\b/g
/** What may stand beside a title without making it another book. */
const ASIDE = /\b(book|bk|vol|volume) \d+|\b(series|saga|trilogy|cycle|chronicles|novel)$/

const contains = (text: string, part: string) => ` ${text} `.includes(` ${part} `)
const without = (text: string, ...taken: (string | null | undefined)[]) =>
  taken.reduce<string>((left, t) => (t ? ` ${left} `.replaceAll(` ${words(t)} `, ' ').trim() : left), text)

/**
 * Whether a release, folder or file is called after this book and no other. Strict, since a guess would file the wrong book: every
 * other part of the name has to be explained. "Dune Messiah - Dune, Book 2" and "Dune: House Atreides" are not Dune.
 */
export function isTitle(name: string, book: Wanted, narrator: string | null = null): boolean {
  const titles = titlesOf(book), bare = spaced(name).replace(READ_BY, ' ')
  if (titles.includes(plain(bare))) return true
  const last = surname(book.author), first = book.author && words(book.author).split(' ').slice(0, -1).join(' ')
  const parts = bare.split(/[:;|()[\]{}]|\s[-–—]\s/).filter((p) => words(p)).map((part) => {
    const number = NUMBERED.exec(part)?.[1]
    let left = without(words(part.replace('#', 'book ')).replace(TAGS, ' ').replace(PART, ' ').replace(/\s+/g, ' ').trim(),
      book.author, last && first ? `${last} ${first}` : null, narrator, ...(narrator ? names(narrator) : []))
    if (left !== last) left = left.replace(/ by$/, '').replace(/^\d{1,3} (?=.)/, '')
    return { number: number === undefined ? null : Number(number), raw: plain(part), left: left === last || left === 'by' ? '' : left, stripped: plain(without(left.replace(/\b(book|bk|vol|volume) \d+( \d+)?\b/g, ' ').replace(/\s+/g, ' ').trim())) }
  })
  const series = book.series && plain(book.series)
  const is = (p: (typeof parts)[number]) => p.number === null
    ? titles.includes(p.raw) || titles.includes(plain(p.left))
    // "Dune, Book 1" is Dune, and "Dune, Book 2" is not
    : titles.includes(p.stripped) && p.number === (book.position ?? 1)
  // the title may itself hold a colon or a hyphen
  const pair = parts.findIndex((p, i) => parts[i + 1] && titles.includes(plain(`${p.left} ${parts[i + 1]!.left}`)))
  const mine = parts.filter((p, i) => is(p) || (pair >= 0 && (i === pair || i === pair + 1)))
  if (!mine.length) return false
  return parts.every((p, i) => {
    if (mine.includes(p) || !p.left || /^\d+$/.test(p.left) || p.left === 'a novel') return true
    // "Dune - Dune Messiah, Book 2" is not Dune
    if (p.number !== null && p.number !== (book.position ?? 1) && titles.some((t) => contains(p.stripped, t))) return false
    return ASIDE.test(p.left) || (!!series && plain(p.left.replace(/ \d+$/, '')) === series)
      // "Mistborn 01 - The Final Empire"
      || (i < parts.indexOf(mine[0]!) && /\D \d{1,3}$/.test(p.left))
  })
}

const PACK = /\b(series|collection|trilogy|duology|quartet|box ?set|omnibus|complete)\b|\bbooks?\s*#?\d+\s*(?:[-–&+,]|to|and)\s*#?\d+|\b\d+\s+(audio ?)?books\b/i
/** Whether a release may hold several books. "The Final Empire (Mistborn Series, Book 1)" is one. */
export const isPack = (name: string) => PACK.test(spaced(name)) && !(NUMBERED.test(name) && !/\bbooks?\s*#?\d+\s*(?:[-–&+,]|to|and)\s*#?\d/i.test(name))

/** text: what its page says of it, like the books in a pack. */
export function holds(release: { title: string; text: string }, book: Wanted, narrator: string | null): 'book' | 'pack' | null {
  const by = surname(book.author), everything = words(`${spaced(release.title)} ${release.text}`)
  if (by && !contains(everything, by)) return null
  if (isTitle(release.title, book, narrator)) return 'book'
  if (!isPack(release.title)) return null
  const series = book.series && plain(book.series)
  if (series && contains(words(spaced(release.title)), series)) return 'pack'
  // a short title like "It" is in every text
  return titlesOf(book).some((t) => t.length >= 5 && contains(everything, t)) ? 'pack' : null
}

// --- Releases

/** What a source says of one release. */
export type Found = {
  guid: string; indexer: string; indexerId: number; title: string; text: string; size: number; seeders: number | null; peers: number | null
  narrator: string | null; format: string | null; bitrate: number | null; infoHash: string | null
  /** A magnet link, or where Prowlarr gives one. Can hold a key: never stored or shown. */
  link: string | null
}
export type EditionRelease = Release & Pick<Found, 'narrator' | 'bitrate' | 'link'> & { format: string | null; pack: boolean }

export const formatOf = (text: string) => /\b(m4b|mp3|m4a|flac|opus|ogg)\b/i.exec(text)?.[1]?.toLowerCase() ?? null
export const bitrateOf = (text: string) => Number(/\b(\d{2,3})\s*k(?:bps|bits?|b)?\b/i.exec(text)?.[1]) || null

/** Every release that has to do with the book, with why it cannot be used if so. The same torrent of two sources is one. */
export function toReleases(found: Found[], book: Wanted): EditionRelease[] {
  const one = new Map<string, Found>()
  for (const raw of found) {
    // before merging, so that a source with tags only does not hide the narrator another one names
    const f = { ...raw, narrator: narratorFor(raw.narrator, book) }
    const key = f.infoHash ?? `${f.indexer}|${f.guid}`, had = one.get(key)
    one.set(key, had ? { ...had, narrator: had.narrator ?? f.narrator, seeders: had.seeders ?? f.seeders, peers: had.peers ?? f.peers, link: had.link ?? f.link, text: `${had.text} ${f.text}` } : f)
  }
  return [...one.values()].map(({ text, ...f }) => {
    const what = holds({ title: f.title, text }, book, f.narrator)
    const reasons = [
      !what && 'It is not this book', !f.narrator && 'It does not name one narrator', what === 'pack' && f.narrator && names(f.narrator).length > 1 && 'It does not say who reads which book',
      /\babridged\b/i.test(f.title) && 'It is abridged', f.seeders === 0 && 'It has no seeders', !f.infoHash && !f.link && 'It has no torrent',
    ].filter((r) => typeof r === 'string')
    return {
      ...f, pack: what === 'pack', quality: [f.format?.toUpperCase() ?? 'Unknown', f.bitrate && `${f.bitrate} kbps`, what === 'pack' && 'series pack'].filter(Boolean).join(', '),
      languages: [], protocol: 'torrent', items: [], acceptable: !reasons.length, reasons,
    }
  })
}

const FORMATS = ['m4b', 'mp3']
/** Best first: m4b, then mp3 by bitrate; one book before a series pack; the most seeders. */
export function rank(releases: EditionRelease[]): EditionRelease[] {
  const format = (r: EditionRelease) => (FORMATS.indexOf(r.format ?? '') + 1 || 3)
  return [...releases].sort((a, b) => format(a) - format(b) || (format(a) === 2 ? (b.bitrate ?? 0) - (a.bitrate ?? 0) : 0)
    || Number(a.pack) - Number(b.pack) || (b.seeders ?? 1) - (a.seeders ?? 1))
}

/** The releases for this narrator, best first. The others say who reads them. */
export const readBy = (releases: EditionRelease[], narrator: string): EditionRelease[] => rank(releases.map((r) =>
  !r.acceptable || narratorKey(r.narrator!) === narratorKey(narrator) ? r : { ...r, acceptable: false, reasons: [`Read by ${r.narrator}`] }))

// --- Files of a torrent

export type TorrentFile = { index: number; name: string; size: number; progress: number; priority: number }
const AUDIO = /\.(m4b|mp3|m4a|flac|opus|ogg)$/i
const COVER = /\.(jpe?g|png)$/i
const folderOf = (path: string) => path.split('/').slice(0, -1).join('/')
const lastOf = (path: string) => path.split('/').at(-1)!
/** A folder that is a piece of a book: "CD1", "Disc 2", "Part 3". */
const PIECE = /\b(cd|dis[ck]|part|pt) ?\d+$/

/** Which files of a torrent are the book. title: the release's. Refuses rather than guesses. */
export function pickFiles(files: { name: string }[], title: string, book: Wanted, narrator: string): { files: string[] } | { refused: string } {
  const all = files.map((f) => f.name), audio = all.filter((f) => AUDIO.test(f))
  if (!audio.length) return { refused: 'The torrent holds no audio file' }
  // both formats of one book would be heard twice
  const best = (list: string[]) => (list.some((f) => /\.m4b$/i.test(f)) && list.some((f) => /\.mp3$/i.test(f)) ? list.filter((f) => /\.m4b$/i.test(f)) : list)
  const covers = (list: string[]) => [...list, ...all.filter((f) => COVER.test(f) && list.some((a) => folderOf(a) === folderOf(f)))]
  const apart = new Set(audio.map(folderOf).filter((f) => !PIECE.test(words(lastOf(f)))))
  if (isTitle(title, book, narrator) || (!isPack(title) && apart.size < 2)) return { files: covers(best(audio)) }

  const unclear = (why: string) => ({ refused: `The torrent holds several books, and ${why}` })
  // the torrent's own folder is named after the pack, or after its first book
  const root = all.every((f) => f.includes('/') && f.split('/')[0] === all[0]!.split('/')[0]) ? 1 : 0
  const named = (path: string) => isTitle(lastOf(path), book, narrator)
  const folders = [...new Set(audio.flatMap((f) => f.split('/').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join('/')).slice(root)))]
  const under = (path: string) => audio.filter((f) => f.startsWith(`${path}/`))
  let mine = folders.filter(named)
  mine = mine.filter((p) => !mine.some((other) => other.startsWith(`${p}/`)))
  // "Mistborn 2" says no title, but the series and the number do
  if (!mine.length && book.position !== null) {
    const numbered = folders.filter((p) => {
      const name = words(lastOf(p).replace('#', 'book ')).replace(TAGS, ' ').replace(/\s+/g, ' ').trim()
      const left = without(name, book.author, narrator, book.series && plain(book.series)).replace(/\bthe\b/g, '').trim()
      return Number(/^(?:book|bk|vol|volume) ?(\d+)$/.exec(left)?.[1] ?? (left !== name && /^\d+$/.test(left) ? left : NaN)) === book.position
    })
    if (numbered.length === 1) mine = numbered
  }
  if (mine.length > 1) {
    const by = mine.filter((p) => names(narrator).every((n) => contains(words(p), words(n))))
    if (by.length === 1) mine = by
  }
  if (mine.length > 1 && !(mine.every((p) => PIECE.test(words(lastOf(p)))) && new Set(mine.map(folderOf)).size === 1)) return unclear('more than one of its folders is called after this one')
  if (mine.length) {
    const chosen = mine.flatMap(under)
    if (chosen.some((f) => mine.every((p) => folderOf(f) !== p && !(folderOf(folderOf(f)) === p && PIECE.test(words(lastOf(folderOf(f)))))))) return unclear('the folder of this one holds other folders')
    return { files: covers(best(chosen)) }
  }
  const single = best(audio.filter((f) => isTitle(lastOf(f).replace(AUDIO, ''), book, narrator)))
  const pieces = single.every((f) => new RegExp(PART.source).test(words(lastOf(f).replace(AUDIO, ''))))
  if (single.length === 1 || (single.length > 1 && pieces && new Set(single.map(folderOf)).size === 1)) return { files: single }
  return unclear(single.length ? 'more than one file is called after this one' : 'none of its folders or files is called after this one')
}

// --- Where it goes

const cut = (text: string, bytes: number) => { while (Buffer.byteLength(text) > bytes) text = [...text].slice(0, -1).join(''); return text }
const safe = (text: string, bytes = 120) => cut(text.normalize('NFC').replace(/[\p{C}/\\:*?"<>|{}]/gu, ' ').replace(/\s+/g, ' ').replace(/^[.\s]+/, ''), bytes).replace(/[.\s]+$/, '') || 'Unknown'

/** The last folder of an Edition. Audiobookshelf reads the narrator out of the braces. */
export const editionFolder = (title: string, narrator: string) => `${safe(title)} {${safe(narrator, 100)}}`

/** The folder in the library. taken: the folders of the books it has; a series called like one of its books would put this inside that book. */
export function destination(book: Wanted, narrator: string, taken: string[]): string[] {
  const author = safe(book.author ?? 'Unknown'), series = book.series && safe(book.series), last = editionFolder(book.title, narrator)
  return series && !taken.includes(`${author}/${series}`) ? [author, series, last] : [author, last]
}

/** Every file's name in the one folder of the Edition; those of several folders get theirs in front, so they stay in order. */
export function filedAs(files: string[]): { from: string; as: string }[] {
  const folders = files.map((f) => f.split('/').slice(0, -1))
  let shared = 0
  while (folders.every((f) => f[shared] !== undefined && f[shared] === folders[0]![shared])) shared++
  const list = [...files].sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).map((from) => {
    const ext = /\.[^.]+$/.exec(from)![0].toLowerCase()
    return { from, ext, as: from.slice(0, -ext.length).split('/').slice(shared).map((p) => safe(p, 2_000)).join(' - ') + ext }
  })
  const fits = list.every((f) => Buffer.byteLength(f.as) <= 240) && new Set(list.map((f) => f.as.toLowerCase())).size === list.length
  return list.map(({ from, ext, as }, i) => ({ from, as: fits ? as : `${String(i + 1).padStart(4, '0')}${ext}` }))
}

export const isEditionOf = (have: Named & { narrator: string | null; folder: string }, book: Named, narrator: string) =>
  (sameBook(have, book) && sameNarrator(have.narrator, narrator)) || (have.folder.split('/').at(-1) === editionFolder(book.title, narrator) && have.folder.split('/')[0] === safe(book.author ?? 'Unknown'))
