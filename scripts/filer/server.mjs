// The only thing that files Editions, because Arrmy itself faces the internet and cannot write to the library. It does one
// thing: hard-link finished audio files out of the book torrents into a new folder of the audiobook library, with a
// metadata.json that names the book. It never overwrites, renames or deletes, and both roots are fixed here. Only Arrmy is
// on its network (docs/adr/0008).
import { existsSync, linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'

const PORT = 7999
const MAX_BODY = 2 * 1024 * 1024
const ROOTS = { torrents: '/data/torrents/books', library: '/data/media/audiobooks' }

const ALLOWED = /\.(m4b|mp3|m4a|flac|opus|ogg|jpe?g|png)$/i
const COVER = /\.(jpe?g|png)$/i
const PIECE = /^(cd|dis[ck]|part|pt)[\W_]*\d+/i

/** One plain name of a file or folder: never a path, nothing hidden. */
const isName = (s) => typeof s === 'string' && s !== '' && s === s.trim() && !s.startsWith('.') && !/[/\\\p{C}]/u.test(s) && Buffer.byteLength(s) <= 255

// Audiobookshelf's default scanner takes this file over the audio files' tags
const SIDECAR = 'metadata.json'
const isText = (s) => typeof s === 'string' && s.trim() !== ''
const TEXTS = (v) => Array.isArray(v) && v.length > 0 && v.every(isText)
const FIELDS = { title: isText, publishedYear: isText, authors: TEXTS, narrators: TEXTS, series: TEXTS }

/** A finished file of a torrent. Torrents can hold symlinks, so the real path must be the very path that was asked for. */
function source(root, from) {
  if (typeof from !== 'string' || !from || from.includes('\0') || from.split('/').some((p) => ['', '.', '..'].includes(p))) throw new Error('That is not a file of a torrent')
  const path = join(root, from)
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat?.isFile() || realpathSync(path) !== path) throw new Error(`${from} is not a plain file in the torrents folder`)
  return { path, stat }
}

/**
 * folder: [author, title {narrator}] or [author, series, title {narrator}]. files: from, a path under the torrents folder, and
 * as, its new name. metadata: what Audiobookshelf is to call the book. Everything is checked before anything is written. Asked again, it finishes what a stop left half done.
 */
export function file({ folder, files, metadata } = {}, roots = ROOTS) {
  if (!Array.isArray(folder) || ![2, 3].includes(folder.length) || !folder.every(isName)) throw new Error('That is not a folder of an author')
  if (!/^[^{}]+ \{[^{}]+\}$/.test(folder.at(-1))) throw new Error('The folder of an Edition ends in its {narrator}')
  if (!Array.isArray(files) || !files.length || files.length > 5000) throw new Error('No files were named')
  if (!files.every((f) => isName(f?.as) && ALLOWED.test(f.as))) throw new Error('Only audio files and covers are filed')
  if (new Set(files.map((f) => f.as.toLowerCase())).size !== files.length) throw new Error('Two files would get the same name')

  if (metadata !== undefined && !(metadata?.constructor === Object && Object.entries(metadata).every(([key, value]) => Object.hasOwn(FIELDS, key) && FIELDS[key](value)))) throw new Error('That is not what is known of a book')
  const sidecar = metadata && JSON.stringify(metadata, null, 2)

  const torrents = realpathSync(roots.torrents), library = realpathSync(roots.library)
  const links = files.map(({ from, as }) => ({ as, ...source(torrents, from) }))
  const folders = folder.map((_, i) => join(library, ...folder.slice(0, i + 1)))
  const target = folders.at(-1)
  for (const path of folders) {
    const stat = lstatSync(path, { throwIfNoEntry: false })
    if (!stat) break
    if (!stat.isDirectory()) throw new Error(`${path} is not a folder`)
    // a folder of an author or series holds folders, and at most a picture
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      const { name } = entry
      if (path === target) {
        const mine = links.find((l) => l.as === name), there = lstatSync(join(path, name))
        if (name === SIDECAR && there.isFile() && readFileSync(join(path, name), 'utf8') === sidecar) continue
        if (there.ino !== mine?.stat.ino || there.dev !== mine.stat.dev) throw new Error(`${path} exists already and holds something else`)
      } else if (entry.isDirectory() ? PIECE.test(name) : !COVER.test(name)) throw new Error(`${path} is a book of its own, so nothing can be filed under it`)
    }
  }
  for (const path of folders) if (!existsSync(path)) mkdirSync(path)
  // written before the audio, so that no scan sees the book without it
  if (sidecar && !existsSync(join(target, SIDECAR))) writeFileSync(join(target, SIDECAR), sidecar, { flag: 'wx' })
  // link() fails when the name is taken, so nothing can be overwritten
  for (const { as, path } of links) if (!existsSync(join(target, as))) linkSync(path, join(target, as))
  return { folder: folder.join('/'), files: links.length }
}

export const filer = (roots = ROOTS) => createServer(async (req, res) => {
  const say = (status, result) => res.writeHead(status, { 'Content-Type': 'application/json', Connection: 'close' }).end(JSON.stringify(result))
  if (req.method === 'GET' && req.url === '/health') return say(200, { ok: true })
  if (req.method !== 'POST' || req.url !== '/file') return say(404, { error: 'Not found' })
  try {
    const parts = []
    let size = 0
    for await (const part of req) {
      if ((size += part.length) > MAX_BODY) return say(413, { error: 'Too many files' })
      parts.push(part)
    }
    const result = file(JSON.parse(Buffer.concat(parts).toString('utf8')), roots)
    console.log(`[filer] ${result.folder}: ${result.files} files`)
    say(200, result)
  } catch (error) {
    console.error(`[filer] ${error.message}`)
    say(400, { error: error.message })
  }
})

if (import.meta.main) filer().listen(PORT, '0.0.0.0')
