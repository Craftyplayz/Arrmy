// The releases of an audiobook and who reads them, from AudioBook Bay (through the VPN) and Prowlarr.
import { abbFetch } from '../abb/relay.ts'
import { arr } from '../apps/arr.ts'
import { env } from '../env.ts'
import { cleanMagnet, magnetHash } from '../manual/rules.ts'
import { surname, titlesOf, words } from '../requests/bookrules.ts'
import {
  bitrateOf, type EditionRelease, formatOf, type Found, isPack, isTitle, narratorIn, narratorOfName, narratorsIn, toReleases, type Wanted,
} from '../requests/editionrules.ts'

/** Book pages opened per search: each is a request to a small site. */
const MAX_PAGES = 8
const LANES = 3
const MINUTE = 60_000
/** How long found releases are good for. Those of a search in which a source failed only shortly. */
export const KEEP = 15 * MINUTE

// --- AudioBook Bay

/** One of its pages, or null when there is none: it answers 404 to a search without results. The tests replace page. */
export const abb = {
  page: async (path: string): Promise<string | null> => {
    const page = await abbFetch(path, { host: env.ABB_HOST, proxy: env.ABB_PROXY })
    if (page.status === 404) return null
    if (page.status !== 200) throw new Error(`AudioBook Bay answered ${page.status}`)
    return page.body.toString('utf8')
  },
}

const ENTITIES: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', hellip: '…' }
const character = (code: number) => (code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '')
// Pages come from outside and can be 5 MB: every pattern here stops at the next tag or after a fixed length, or it could take minutes.
/** The words of a piece of HTML, a line for each row or paragraph. */
const textOf = (html: string) => html.replace(/<(script|style)\b.*?(?:<\/\1>|$)/gis, ' ').replace(/\s+/g, ' ').replace(/<\/?(p|br|div|tr|h\d|li|table)\b[^<>]*>/gi, '\n').replace(/<[^<>]*>/g, ' ')
  .replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (all, decimal, hex, name) => (decimal ? character(Number(decimal)) : hex ? character(parseInt(hex, 16)) : ENTITIES[name.toLowerCase()] ?? all))
  .replace(/[ \t]+/g, ' ').replace(/ ?\n[ \n]*/g, '\n').trim()

/** The posts of a search page: a name and the path of its own page. Some posts are sent in base64. */
export function abbList(html: string): { title: string; path: string }[] {
  const hidden = [...html.matchAll(/<div\b[^<>]{0,300}?class="[^"<>]{0,100}\bre-ab\b[^"<>]{0,100}"[^<>]{0,300}>([A-Za-z0-9+/=\s]+)<\/div>/g)].map((m) => Buffer.from(m[1]!, 'base64').toString('utf8'))
  return [html, ...hidden].flatMap((part) => [...part.matchAll(/class="postTitle"[^<>]{0,300}>\s{0,100}<h2[^<>]{0,300}>\s{0,100}<a\b[^<>]{0,300}?href="([^"<>]{1,500})"[^<>]{0,300}>(.{0,1000}?)<\/a>/gis)]).flatMap(([, href, title]) => {
    // only the path counts, so a page can never lead to another site
    const path = URL.canParse(href!, 'https://abb/') ? new URL(href!, 'https://abb/').pathname : ''
    return /^\/[\w.-]+\/[\w.%-]+\/?$/.test(path) ? [{ title: textOf(title!), path }] : []
  })
}

const UNITS: Record<string, number> = { K: 1e3, M: 1e6, G: 1e9, T: 1e12 }

/** What a book's page says. Without an info hash it is no use. */
export function abbDetail(html: string) {
  const content = html.slice(Math.max(html.search(/class="postTitle"/), 0)), text = textOf(content)
  const says = (label: string) => new RegExp(`(?:^|\\n) ?${label}\\s*:?\\s*([^\\n]{1,300})`, 'i').exec(text)?.[1]?.trim()
  const hash = /Info ?Hash\s*:?\s*([0-9a-f]{40})\b/i.exec(text)?.[1]?.toUpperCase() ?? null
  const [, amount, unit] = /File Size\s*:?\s*([\d.,]{1,20}) ?([KMGT])i?B/i.exec(text) ?? []
  const trackers = [...text.matchAll(/\b(?:udp|https?):\/\/[^\s<>"]{1,300}announce[^\s<>"]{0,300}/gi)].map((m) => m[0])
  const format = says('Format'), bitrate = /Bitrate\s*:?\s*([^\n]{1,300})/i.exec(text)?.[1]
  return {
    author: says('Written by') ?? null, narrator: narratorIn(says('(?:Read|Narrated) by')), format: format ? formatOf(format) : null, bitrate: bitrate ? bitrateOf(bitrate) : null,
    size: amount ? Math.round(Number(amount.replace(',', '')) * UNITS[unit!.toUpperCase()]!) : 0, text, hash,
    magnet: hash && cleanMagnet(`magnet:?xt=urn:btih:${hash}${trackers.map((t) => `&tr=${encodeURIComponent(t)}`).join('')}`, hash),
  }
}

let busy = 0
const waiting: (() => void)[] = []
/** At most LANES pages at a time, whoever asks for them. */
async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (busy >= LANES) await new Promise<void>((ok) => waiting.push(ok))
  else busy++
  try {
    return await work()
  } finally {
    const next = waiting.shift()
    if (next) next()
    else busy--
  }
}

/** By title, and by series for packs that do not name the book. Without what follows a colon: the sites search for every word. */
function queries(book: Wanted): string[] {
  const by = surname(book.author) ?? '', name = book.title.split(/[:(]/)[0]!.trim() || book.title
  // an apostrophe becomes a space, as the sites split words there
  const ask = (text: string) => `${words(text.replace(/['’‘]/g, ' '))} ${by}`.trim()
  return [...new Set([ask(name), ...(book.series ? [ask(book.series)] : [])])]
}

const asked = new Map<string, { at: number; answer: Promise<unknown> }>()
/** One answer for all who ask the same within 2 minutes: every book of a series searches for the series too. A failure is asked again. */
function once<T>(key: string, work: () => Promise<T>): Promise<T> {
  const now = Date.now(), have = asked.get(key)
  if (have && now - have.at < 2 * MINUTE) return have.answer as Promise<T>
  for (const [k, old] of asked) if (now - old.at >= 2 * MINUTE) asked.delete(k)
  const answer = work()
  asked.set(key, { at: now, answer })
  const drop = () => { if (asked.get(key)?.answer === answer) asked.delete(key) }
  answer.catch(drop)
  setTimeout(drop, 2 * MINUTE).unref() // a page can be 5 MB: not held until the next search
  return answer
}

/** A page in its turn. An empty one is no answer: AudioBook Bay drops some VPN addresses that way. */
const ask = (path: string): Promise<string | null> => once(`abb ${path}`, async () => {
  const page = await inTurn(() => abb.page(path))
  if (page === '') throw new Error('AudioBook Bay answered with an empty page')
  return page
})

async function fromAbb(book: Wanted): Promise<Found[]> {
  const posts = new Map<string, string>()
  for (const page of await Promise.all(queries(book).map((q) => ask(`/?${new URLSearchParams({ s: q, cat: 'undefined,undefined' })}`)))) {
    for (const { title, path } of page ? abbList(page) : []) posts.set(path, title)
  }
  const names = titlesOf(book), promising = [...posts].map(([path, title]) => ({
    path, title, worth: isTitle(title, book) ? 2 : isPack(title) || names.some((n) => ` ${words(title)} `.includes(` ${n} `)) ? 1 : 0,
  })).filter((p) => p.worth).sort((a, b) => b.worth - a.worth).slice(0, MAX_PAGES)
  // one page that fails does not lose the others
  const pages = await Promise.allSettled(promising.map((p) => ask(p.path)))
  if (pages.length && pages.every((p) => p.status === 'rejected')) throw (pages[0] as PromiseRejectedResult).reason
  return promising.flatMap(({ path, title }, i) => {
    const page = pages[i]!
    if (page.status === 'rejected' || !page.value) return []
    const d = abbDetail(page.value)
    return [{
      guid: path, indexer: 'AudioBook Bay', indexerId: 0, title, text: `${d.author ?? ''} ${d.text}`, size: d.size, seeders: null, peers: null,
      narrator: d.narrator ?? narratorOfName(title), format: d.format ?? formatOf(title), bitrate: d.bitrate ?? bitrateOf(title), infoHash: d.hash, link: d.magnet,
    }]
  })
}

// --- Prowlarr

async function fromProwlarr(book: Wanted): Promise<Found[]> {
  const found = (await Promise.all(queries(book).map((query) => once(`prowlarr ${query}`, () =>
    arr('prowlarr', 90_000).get<any[]>(`/search?${new URLSearchParams({ query, categories: '3030', type: 'search', limit: '100' })}`))))).flat()
  return found.filter((x) => x.protocol === 'torrent' && x.title).map((x) => ({ ...x, title: String(x.title).slice(0, 500) })).map((x) => {
    const link = [x.magnetUrl, x.guid, x.downloadUrl].find((l) => typeof l === 'string' && l.startsWith('magnet:')) ?? x.magnetUrl ?? x.downloadUrl ?? null
    return {
      guid: String(x.guid), indexer: String(x.indexer ?? 'Prowlarr'), indexerId: Number(x.indexerId) || 0, title: x.title, text: '', size: Number(x.size) || 0,
      seeders: x.seeders ?? null, peers: x.leechers ?? null, narrator: narratorOfName(x.title), format: formatOf(x.title), bitrate: bitrateOf(x.title),
      infoHash: /^[0-9a-f]{40}$/i.test(x.infoHash ?? '') ? x.infoHash.toUpperCase() : link ? magnetHash(link) : null, link,
    }
  })
}

/** The magnet link of a release, or null when it only comes as a file. Prowlarr's own links lead to one. */
export async function magnetOf({ link, infoHash }: Pick<Found, 'link' | 'infoHash'>): Promise<{ hash: string; magnet: string } | null> {
  let magnet = link
  if (link && !link.startsWith('magnet:') && URL.canParse(link)) {
    const { pathname, search } = new URL(link) // its own address may be another name of the same Prowlarr
    // joined as text: as a relative address, "//host" would lead to another site
    const answer = /^\/(?!\/)/.test(pathname) ? await fetch(env.PROWLARR_URL + pathname + search, { redirect: 'manual', signal: AbortSignal.timeout(30_000) }).catch(() => null) : null
    await answer?.body?.cancel()
    magnet = answer?.headers.get('location') ?? null
  }
  const hash = magnet ? magnetHash(magnet) : null
  if (hash) return { hash, magnet: cleanMagnet(magnet!, hash) }
  return infoHash ? { hash: infoHash, magnet: `magnet:?xt=urn:btih:${infoHash}` } : null
}

// --- Both

export type Releases = { releases: EditionRelease[]; /** The sources that did not answer. */ failed: string[] }
type Kept = { at: number; found: Promise<Releases>; failed: boolean }
// on globalThis because Next bundles the loop and the pages apart: what was offered is what gets downloaded
const kept = ((globalThis as { arrmyNarrators?: Map<string, Kept> }).arrmyNarrators ??= new Map())

async function look(book: Wanted): Promise<Releases> {
  const failed: string[] = []
  const none = (source: string) => (error: Error) => { console.error(`[narrators] ${source}: ${error.message}`); failed.push(source); return [] }
  const found = await Promise.all([fromAbb(book).catch(none('AudioBook Bay')), fromProwlarr(book).catch(none('Prowlarr'))])
  if (failed.length === 2) throw new Error('Neither AudioBook Bay nor Prowlarr answers')
  return { releases: toReleases(found.flat(), book), failed }
}

/** Every release that has to do with the book. Kept for a while. */
export function releasesOf(book: Wanted): Promise<Releases> {
  const now = Date.now(), key = JSON.stringify([book.title, book.author, book.series, book.position])
  for (const [k, { at, failed }] of kept) if (now - at > (failed ? MINUTE : KEEP)) kept.delete(k)
  const before = kept.get(key)
  if (before) return before.found
  const entry: Kept = { at: now, found: look(book), failed: false }
  kept.set(key, entry)
  entry.found.then((r) => { entry.failed = r.failed.length > 0 }, () => kept.delete(key))
  return entry.found
}
export const forgetReleases = () => (kept.clear(), asked.clear())

/** The narrators there is something to download of. */
export const narratorsOf = async (book: Wanted) => narratorsIn((await releasesOf(book)).releases.filter((r) => r.acceptable))
