// What a pasted magnet link or an uploaded file may be, without I/O. The upload box imports this too.
import { words } from '../requests/bookrules.ts'
import { isBook, type MediaType } from '../requests/rules.ts'

// shortcut: Next's proxy keeps only the first 10 MB of a body. Larger chunks need src/proxy.ts to skip the upload route.
export const CHUNK = 8 * 1024 * 1024

// --- Magnet links

/** The torrent's hash in capitals, or null when this is not a magnet link of one torrent. */
export function magnetHash(link: string): string | null {
  if (link.length > 20_000 || !/^magnet:\?/i.test(link)) return null
  const topics = new URLSearchParams(link.slice(8)).getAll('xt').flatMap((x) => /^urn:btih:([0-9a-f]{40}|[a-z2-7]{32})$/i.exec(x)?.[1]?.toUpperCase() ?? [])
  if (topics.length !== 1) return null
  return topics[0]!.length === 40 ? topics[0]! : fromBase32(topics[0]!)
}

function fromBase32(text: string): string {
  let bits = 0n
  for (const letter of text) bits = (bits << 5n) | BigInt('ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(letter))
  return bits.toString(16).padStart(40, '0').toUpperCase()
}

/** A name with a dot that is not one of a home network; never an IP address, private or not, or a container's name. */
const isPublicName = (host: string) => /\.[a-z][a-z0-9-]+$/i.test(host) && !/\.(localhost|local|lan|internal|arpa)$/i.test(host)

/** The link again, from its hash and its public trackers. Everything else in it could send qBittorrent to other addresses. */
export function cleanMagnet(link: string, hash: string): string {
  const trackers = new URLSearchParams(link.trim().slice(8)).getAll('tr').filter((t) => /^(udp|https?|wss?):\/\//i.test(t) && URL.canParse(t) && isPublicName(new URL(t).hostname))
  return `magnet:?xt=urn:btih:${hash}${trackers.slice(0, 50).map((t) => `&tr=${encodeURIComponent(t)}`).join('')}`
}

/**
 * How qBittorrent is to add a book torrent: into a folder of its own. A library file that is a hard link shares its content with
 * the torrent's, so a later torrent with the same names in the same place would rewrite the library's copy.
 */
export const ownFolder = (hash: string) => ({ autoTMM: 'false', savepath: `/data/torrents/books/${hash.toLowerCase()}` })

// --- Files

/** Left free on the media drive, whatever is uploaded. */
const MARGIN = 10e9
/** reserved: what the other open uploads still have to write. */
export const fits = (free: number, needed: number, reserved: number) => free - reserved - MARGIN >= needed

const VIDEO = ['mkv', 'mp4', 'm4v', 'avi', 'ts']
const AUDIO = ['m4b', 'mp3', 'm4a', 'flac', 'opus', 'ogg']
export const EXTENSIONS: Record<MediaType, string[]> = { movie: VIDEO, tv: VIDEO, ebook: ['epub', 'pdf', 'mobi', 'azw3'], audiobook: AUDIO, podcast: [], music: [], manga: [], comic: [] }

export const extension = (name: string) => /\.([^./\\]+)$/.exec(name)?.[1]?.toLowerCase() ?? ''

/** A plain file name to write the upload under. Throws in words for the Admin. */
export function safeName(name: string, type: MediaType): string {
  const last = name.normalize('NFC').split(/[/\\]/).at(-1)!
  const clean = last.replace(/[\p{C}<>:"|?*]/gu, '').replace(/^[.\s]+|[.\s]+$/g, '')
  const ext = extension(clean)
  if (['srt', 'ass'].includes(ext) && !isBook(type)) throw new Error('Radarr and Sonarr cannot import a subtitle by itself. Upload it in Bazarr.')
  if (!EXTENSIONS[type].includes(ext)) throw new Error(`Only these files can be uploaded here: ${EXTENSIONS[type].join(', ')}.`)
  let stem = clean.slice(0, -ext.length - 1).trimEnd()
  if (!stem) throw new Error('That file has no name.')
  while (new TextEncoder().encode(stem).length > 180) stem = [...stem].slice(0, -1).join('')
  return `${stem}.${ext}`
}

/**
 * The folder of a torrent to hand to LazyLibrarian, relative to where the torrent is saved. LazyLibrarian imports what lies
 * directly in one folder, and renames the folder when it finds nothing there, which would stop the seeding: so it only
 * gets a folder that is the torrent's own and holds every file of the book. accepted: the extensions it is set to file.
 */
export function bookFolder(files: string[], type: 'audiobook' | 'ebook', accepted: string[]): { folder: string } | { refused: string } {
  const of = (list: string[]) => files.filter((f) => list.includes(extension(f)))
  const books = of(accepted)
  if (!books.length) return { refused: `The torrent holds no ${type} file that LazyLibrarian files (${accepted.join(', ')})` }
  // LazyLibrarian could file it as the audiobook instead
  if (type === 'ebook' && of(AUDIO).length) return { refused: 'The torrent holds an audiobook too, and LazyLibrarian cannot tell which one is meant. Upload the ebook file instead' }
  const folders = [...new Set(books.map((f) => f.split('/').slice(0, -1).join('/')))]
  if (folders.length > 1) return { refused: 'The files are spread over several folders, and LazyLibrarian files only one. Put them in one file and upload that' }
  // ".unpack" is what LazyLibrarian calls its own copies, which it deletes
  if (!folders[0] || folders[0].includes('.unpack') || folders[0].split('/').includes('..')) return { refused: 'The torrent has no folder of its own that LazyLibrarian can read. Upload the file instead' }
  return { folder: folders[0] }
}

/**
 * Which folder of a torrent LazyLibrarian picked, and then could not match, holds the book; null when none can be told.
 * accepted: the extensions it files, best first. An audiobook spread over discs is the torrent's whole folder.
 */
export function unmatchedFolder(files: string[], type: 'audiobook' | 'ebook', accepted: string[], title: string): string | null {
  const folderOf = (f: string) => f.split('/').slice(0, -1).join('/')
  const all = [...new Set(files.filter((f) => accepted.includes(extension(f))).map(folderOf))]
  // a file without a folder of its own lies among every other download
  if (all.some((f) => !f || f.includes('.unpack') || f.split('/').includes('..'))) return null
  if (all.length < 2) return all[0] ?? null
  if (type === 'audiobook') {
    const [root, ...more] = [...new Set(all.map((f) => f.split('/')[0]!))]
    // with some files beside the discs, LazyLibrarian would file only those
    return more.length || all.includes(root!) ? null : root!
  }
  // of several, only one that names the book: a pack can hold other books too
  const wanted = words(title).split(' ').filter((w) => !['the', 'a', 'an', 'of', 'and', 'or', 'in', 'to'].includes(w))
  return all.map((folder) => {
    const inside = files.filter((f) => folderOf(f) === folder), named = words([...folder.split('/').slice(1), ...inside.map((f) => f.split('/').at(-1))].join(' ')).split(' ')
    return {
      folder, audio: inside.some((f) => AUDIO.includes(extension(f))), names: wanted.some((w) => named.includes(w)),
      rank: Math.min(...inside.map((f) => accepted.indexOf(extension(f))).filter((i) => i >= 0)),
    }
  }).filter((c) => c.names && !c.audio).sort((a, b) => a.rank - b.rank || (a.folder < b.folder ? -1 : 1))[0]?.folder ?? null
}

// --- What Radarr or Sonarr makes of the files

export type Candidate = {
  path: string; size: number
  /** Known to the app well enough to import. */
  ready: boolean
  /** The episodes it brings, or the movie; whether the library has one of them already. */
  items: number[]; hasFile: boolean
  reasons: string[]
}
export type Skipped = { file: string; why: string }

/** Which files to import, and why not the others. The Admin's choice overrules the app, but never replaces a file with one the app ranks no better. */
export function chooseFiles<T extends Candidate>(files: T[], movie: boolean): { chosen: T[]; skipped: Skipped[] } {
  const skipped: Skipped[] = [], chosen: T[] = [], taken = new Set<number>()
  for (const f of [...files].sort((a, b) => b.size - a.size)) {
    const why = f.reasons.some((r) => /^sample$/i.test(r.trim())) ? 'It is a sample'
      : !f.items.length ? `Sonarr does not know which episode it is${f.reasons.length ? `: ${f.reasons.join('; ')}` : ''}`
      : f.items.some((i) => taken.has(i)) ? (movie ? 'Only the largest video is the movie' : 'A larger file is the same episode')
      : f.hasFile && f.reasons.length ? `The library has it already: ${f.reasons.join('; ')}`
      : !f.ready ? `The app could not read it${f.reasons.length ? `: ${f.reasons.join('; ')}` : ''}`
      : null
    if (why) skipped.push({ file: f.path.split('/').at(-1)!, why })
    else { chosen.push(f); for (const i of f.items) taken.add(i) }
  }
  return { chosen, skipped }
}
