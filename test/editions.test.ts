import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, beforeEach, mock, test } from 'node:test'
import { filer } from '../scripts/filer/server.mjs'
import { requestInput, safeRequest } from '../src/app/requests/view.ts'
import type { Account } from '../src/lib/accounts.ts'
import { abb, abbDetail, abbList, forgetReleases, magnetOf, narratorsOf } from '../src/lib/books/narrators.ts'
import { db, migrate } from '../src/lib/db.ts'
import { addMagnet, startUpload } from '../src/lib/manual/index.ts'
import { listProblems } from '../src/lib/problems.ts'
import { bookSearches } from '../src/lib/requests/books.ts'
import { bookStates, createRequest, getRequest, listRequests, narratorsFor, removeRequest, requestLog, stuck } from '../src/lib/requests/index.ts'
import { checkSoon, tick } from '../src/lib/requests/loop.ts'
import { downloadsOf } from '../src/lib/requests/store.ts'

const admin: Account = { id: 1, username: 'boss', role: 'admin' }, mum: Account = { id: 2, username: 'mum', role: 'requester' }
const MINUTE = 60_000, JULIET = 'A1'.repeat(20), EMMA_T = 'B2'.repeat(20), PACK = 'C3'.repeat(20), LOW = 'D4'.repeat(20)

const dir = mkdtempSync(join(tmpdir(), 'arrmy-editions-')), roots = { torrents: join(dir, 'torrents'), library: join(dir, 'library') }
// the free ebook sites are never reached from tests
Object.assign(process.env, {
  FADEDPAGE_URL: 'http://127.0.0.1:9', GUTENBERG_URL: 'http://127.0.0.1:9',
  ARRMY_DB: join(dir, 'arrmy.db'), SESSION_SECRET: 's', RADARR_API_KEY: 'k', SONARR_API_KEY: 'k', PROWLARR_API_KEY: 'k', QBIT_PASSWORD: 'q', LAZYLIBRARIAN_API_KEY: 'k',
  ABS_API_KEY: 'k', HARDCOVER_TOKEN: 't', ADMIN_USERNAME: 'boss', ADMIN_PASSWORD: 'password1',
})
mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-31T12:00:00Z') })
const servers: Server[] = []
after(() => {
  for (const s of servers) s.close()
  db().close()
  rmSync(dir, { recursive: true })
})
const listen = async (server: Server) => {
  servers.push(server)
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}
type Call = { method: string; path: string; query: URLSearchParams; form: URLSearchParams; data: any }
class Status { code: number; headers: Record<string, string>; constructor(code: number, headers = {}) { this.code = code; this.headers = headers } }
const serve = (handle: (call: Call) => unknown) => listen(createServer((req, res) => {
  let body = ''
  req.on('data', (d) => (body += d)).on('end', () => {
    const url = new URL(req.url!, 'http://x')
    let answer: unknown
    try {
      answer = handle({ method: req.method!, path: url.pathname, query: url.searchParams, form: new URLSearchParams(body), data: body.startsWith('{') ? JSON.parse(body) : null })
    } catch (error) {
      console.error(error)
      answer = new Status(500)
    }
    if (answer instanceof Status) return void res.writeHead(answer.code, answer.headers).end()
    res.setHeader('Set-Cookie', 'SID=abc; path=/')
    res.end(typeof answer === 'string' ? answer : JSON.stringify(answer ?? null))
  })
}))

// Hand-made pages in the shape AudioBook Bay's are known to have; none was fetched.
const post = (slug: string, title: string) => `<div class="post"><div class="postTitle"><h2><a href="/abss/${slug}/" rel="bookmark">${title}</a></h2></div>
  <div class="postInfo">Category: Classic&nbsp; <br>Language: English</div><div class="postContent"><p>Posted: 1 Jan 2020<br>Format: <span>M4B</span> / Bitrate: <span>64 Kbps</span><br>File Size: <span>1.5</span> GBs</p></div></div>`
const detail = (title: string, narrator: string, format: string, bitrate: number, hash: string, more = '') => `<html><script>var x = "Read by: Nobody"</script><div class="postTitle"><h1 itemprop="name">${title}</h1></div>
  <div class="postContent"><div class="desc"><p>Written by <span class="author">Jane Austen</span><br />
  Read by <span class="narrator" itemprop="author"><a href="/n">${narrator}</a></span><br />Format: <span class="format">${format}</span><br />Bitrate: <span class="bitrate">${bitrate} Kbps</span><br />Unabridged</p>${more}</div>
  <table class="torrent_info"><tr><td>Tracker:</td><td>udp://tracker.example.org:80/announce</td></tr><tr><td>Tracker:</td><td>http://192.168.16.1:80/announce</td></tr>
  <tr><td>File Size:</td><td>1.5 GBs</td></tr><tr><td>Info Hash:</td><td>${hash.toLowerCase()}</td></tr></table></div></html>`

const WORKS = [['Emma', 1], ['Persuasion', 2]].map(([title, n]) => ({ key: `/works/OL${n}W`, title, author_key: ['OL7A'], author_name: ['Jane Austen'], edition_count: 9, first_publish_year: 1815 }))
type File = { name: string; size: number; progress: number; priority: number }

/** AudioBook Bay, Prowlarr, qBittorrent, Audiobookshelf and LazyLibrarian, as far as Editions need them. */
class World {
  /** What AudioBook Bay lists, whatever is searched, and its pages. */
  list = post('emma-low', 'Emma - Jane Austen [MP3]') + post('emma-1', 'Emma &#8211; Jane Austen') + post('emma-t', 'Emma - Jane Austen') + post('other', 'Emma Brown - Clare Boylan')
  pages: Record<string, string | null> = {
    '/abss/emma-1/': detail('Emma', 'Juliet Stevenson', 'M4B', 64, JULIET), '/abss/emma-low/': detail('Emma', 'Juliet Stevenson', 'MP3', 128, LOW), '/abss/emma-t/': detail('Emma', 'Emma Thompson', 'M4B', 64, EMMA_T),
    '/abss/other/': detail('Emma Brown', 'Somebody Else', 'M4B', 64, 'E5'.repeat(20)),
  }
  abbDown = false
  asked: string[] = []
  prowlarr: any[] = []
  torrents = new Map<string, { state: string; category: string; downloaded: number; files: File[]; path?: string }>()
  /** What a torrent turns out to hold. */
  holds: Record<string, string[]> = { [JULIET]: ['Emma/01.m4b', 'Emma/cover.jpg'], [LOW]: ['Emma low/01.mp3'], [EMMA_T]: ['Emma T/01.m4b'], [PACK]: ['Austen/1 - Emma/01.mp3', 'Austen/1 - Emma/02.mp3', 'Austen/2 - Persuasion/01.mp3'] }
  qbitPosts: string[] = []
  shelf: any[] = []
  scans = 0
  ll: string[] = []
  qbit = ({ method, path, form, query }: Call): unknown => {
    const at = path.replace('/api/v2', ''), hash = (form.get('hash') ?? form.get('hashes') ?? query.get('hash') ?? query.get('hashes') ?? '').toUpperCase(), t = this.torrents.get(hash)
    if (at === '/auth/login') return 'Ok.'
    if (at === '/transfer/info') return { connection_status: 'connected' }
    if (method === 'POST') this.qbitPosts.push([at, hash.slice(0, 2), form.get('id'), form.get('priority')].filter(Boolean).join(' '))
    if (at === '/torrents/add') {
      assert.deepEqual([form.get('category'), form.get('stopCondition')], ['books', 'MetadataReceived'])
      assert.ok(!form.get('urls')!.includes('192.168'))
      const added = /btih:(\w{40})/.exec(form.get('urls')!)![1]!
      this.torrents.set(added, { state: 'metaDL', category: 'books', downloaded: 0, files: [], path: form.get('savepath')! })
      assert.deepEqual([form.get('autoTMM'), form.get('savepath')], ['false', `/data/torrents/books/${added.toLowerCase()}`])
      return 'Ok.'
    }
    if (at === '/torrents/info') {
      return hash.split('|').flatMap((h) => {
        const x = this.torrents.get(h), on = x?.files.filter((f) => f.priority) ?? []
        return x ? [{ hash: h.toLowerCase(), state: x.state, category: x.category, downloaded: x.downloaded, size: on.length, progress: on.length ? on.reduce((s, f) => s + f.progress, 0) / on.length : 0, dlspeed: 1, num_seeds: 1, num_leechs: 0, has_metadata: x.files.length > 0, name: 'x', save_path: x.path ?? '/data/torrents/books' }] : []
      })
    }
    if (at === '/torrents/files') return t ? t.files.map((f, index) => ({ index, ...f })) : new Status(404)
    if (at === '/torrents/filePrio') return form.get('id')!.split('|').forEach((i) => { t!.files[Number(i)]!.priority = Number(form.get('priority')) }), ''
    if (at === '/torrents/start') return (t!.state = 'downloading'), ''
    if (at === '/torrents/delete') return this.torrents.delete(hash), ''
    throw new Error(path)
  }
  /** The file list arrives, and qBittorrent stops as it was told. */
  metadata(hash: string) { Object.assign(this.torrents.get(hash)!, { state: 'stoppedDL', files: this.holds[hash]!.map((name) => ({ name, size: 10, progress: 0, priority: 1 })) }) }
  finish(hash: string) {
    const t = this.torrents.get(hash)!, folder = join(roots.torrents, t.path ? hash.toLowerCase() : '')
    t.downloaded += 100
    for (const f of t.files.filter((x) => x.priority)) {
      f.progress = 1
      mkdirSync(dirname(join(folder, f.name)), { recursive: true })
      writeFileSync(join(folder, f.name), f.name)
    }
  }
}
let world = new World()
abb.page = async (path) => {
  world.asked.push(path)
  if (world.abbDown) throw new Error('boom')
  return path.startsWith('/?') ? world.list : world.pages[path] ?? null
}
process.env.PROWLARR_URL = await serve(({ path, query }) => {
  if (path.endsWith('/download')) return new Status(301, { Location: `magnet:?xt=urn:btih:${LOW}&tr=udp://t.example.org:1/announce` })
  assert.deepEqual([path, query.get('categories')], ['/api/v1/search', '3030'])
  return world.prowlarr
})
process.env.QBIT_URL = await serve((c) => world.qbit(c))
process.env.LAZYLIBRARIAN_URL = await serve(({ form }) => { world.ll.push(form.get('cmd')!); return [] })
process.env.ABS_URL = await serve(({ method, path }) => {
  if (path === '/api/libraries') return { libraries: [{ id: 'a', name: 'AudioBooks', mediaType: 'book', folders: [{ fullPath: '/audiobooks' }] }] }
  if (path === '/api/libraries/a/items') return { results: world.shelf }
  if (path === '/api/libraries/a/scan' && method === 'POST') return world.scans++, 'OK'
  throw new Error(`${method} ${path}`)
})
process.env.RADARR_URL = process.env.SONARR_URL = await serve(() => ({}))
process.env.FILER_URL = await listen(filer(roots))
process.env.OPENLIBRARY_URL = await serve(({ query }) => {
  const one = /key:"([^"]+)"/.exec(query.get('q')!)?.[1]
  return { docs: one ? WORKS.filter((w) => w.key === one) : WORKS }
})
process.env.HARDCOVER_URL = await serve(() => ({ data: { series: [{ name: 'Austen Novels', author: { name: 'Jane Austen' }, book_series: [
  { position: 1, book: { title: 'Emma', release_date: null } }, { position: 2, book: { title: 'Persuasion', release_date: null } }] }] } }))

beforeEach(() => {
  world = new World()
  forgetReleases()
  db().exec('DELETE FROM problems; DELETE FROM requests')
  for (const root of Object.values(roots)) { rmSync(root, { recursive: true, force: true }); mkdirSync(root) }
})
const quiet = console.error
console.error = (text: unknown) => { if (!/boom|Prowlarr|filer/.test(String(text))) quiet(text) }
console.log = () => {}

const round = async (ms = 30_000) => { mock.timers.tick(ms); checkSoon(); await tick() }
const open = () => listProblems().map((p) => p.kind)
const emma = (narrator = 'Juliet Stevenson', account = mum) => createRequest(account, { mediaType: 'audiobook', scope: 'title', id: 1, narrators: { 1: narrator } })
const deletes = () => world.qbitPosts.filter((p) => p.startsWith('/torrents/delete'))
const states = (id: number) => downloadsOf(id).map((d) => `${d.hash?.slice(0, 2)} ${d.state}`)
const pack = (list = '') => {
  world.list = post('pack', 'Austen Novels Collection - Jane Austen')
  world.pages['/abss/pack/'] = detail('Austen Novels Collection', 'Juliet Stevenson', 'MP3', 64, PACK, `<p>Emma, Persuasion${list}</p>`)
}
const series = (narrators: Record<number, string>, books = [1, 2]) => createRequest(mum, { mediaType: 'audiobook', scope: 'series', id: 12, books, narrators })

test('AudioBook Bay pages: titles and paths, and what a book\'s page says', () => {
  const hidden = `<div class="post re-ab" style="display:none">${Buffer.from(post('hidden', 'Hidden')).toString('base64')}</div>`
  assert.deepEqual(abbList(`${post('emma-1', 'Emma &#8211; Jane &amp; Co')}${hidden}${post('x', 'Away').replace('/abss/x/', 'https://evil.example/abss/x/')}${post('x', 'Bad').replace('/abss/x/', '/a/../../x?y')}`),
    [{ title: 'Emma – Jane & Co', path: '/abss/emma-1/' }, { title: 'Away', path: '/abss/x/' }, { title: 'Hidden', path: '/abss/hidden/' }])
  const d = abbDetail(world.pages['/abss/emma-1/']!)
  assert.deepEqual([d.author, d.narrator, d.format, d.bitrate, d.size, d.hash], ['Jane Austen', 'Juliet Stevenson', 'm4b', 64, 1.5e9, JULIET])
  assert.equal(d.magnet, `magnet:?xt=urn:btih:${JULIET}&tr=${encodeURIComponent('udp://tracker.example.org:80/announce')}`, 'only public trackers')
  assert.equal(abbDetail('<p>gone</p>').hash, null)
})

test('the narrators there are releases of, from both sources, each looked up once', async () => {
  world.prowlarr = [
    { protocol: 'torrent', guid: 'g1', indexer: 'Idx', title: 'Jane Austen - Emma (read by JULIET STEVENSON) MP3', size: 5, seeders: 4, infoHash: 'F6'.repeat(20) },
    { protocol: 'torrent', guid: 'g2', indexer: 'Idx', title: 'Jane Austen - Emma (read by Dead Reader)', seeders: 0, infoHash: 'F7'.repeat(20) },
    { protocol: 'usenet', guid: 'g3', indexer: 'Nzb', title: 'Jane Austen - Emma (read by Usenet Reader)' }]
  assert.deepEqual(await narratorsFor('title', 1), { names: { 1: ['Emma Thompson', 'Juliet Stevenson'] }, missing: false })
  const before = world.asked.length
  assert.deepEqual(world.asked.filter((p) => p.startsWith('/?')), ['/?s=emma+austen&cat=undefined%2Cundefined'])
  await narratorsFor('title', 1)
  assert.equal(world.asked.length, before)
})

test('one source that is down leaves the other; both down is said', async () => {
  world.abbDown = true
  world.prowlarr = [{ protocol: 'torrent', guid: 'g', indexer: 'Idx', title: 'Emma - Jane Austen - read by Juliet Stevenson', seeders: 1, infoHash: 'F6'.repeat(20) }]
  assert.deepEqual((await narratorsFor('title', 1)).names, { 1: ['Juliet Stevenson'] })
  forgetReleases()
  const url = process.env.PROWLARR_URL
  process.env.PROWLARR_URL = 'http://127.0.0.1:9'
  assert.deepEqual(await narratorsFor('title', 1), { names: {}, missing: true })
  await assert.rejects(emma(), /cannot be looked up right now/)
  process.env.PROWLARR_URL = url
  assert.equal(listRequests().length, 0)
})

test('the books of a series search for the series once between them', async () => {
  const book = (title: string) => narratorsOf({ title, author: 'Jane Austen', position: null, series: 'Austen Novels' })
  await Promise.all([book('Emma'), book('Persuasion')])
  assert.equal(world.asked.filter((path) => /austen\+novels/i.test(path)).length, 1)
  assert.equal(world.asked.filter((path) => path.startsWith('/?')).length, 3)
})

test('no narrator found while a source failed is not looked up yet, not read by nobody', async () => {
  world.abbDown = true
  assert.deepEqual(await narratorsFor('title', 1), { names: {}, missing: true })
  forgetReleases()
  world.abbDown = false
  world.list = '' // how it answers a VPN address it drops
  assert.deepEqual(await narratorsFor('title', 1), { names: {}, missing: true })
  forgetReleases()
  world.prowlarr = [{ protocol: 'torrent', guid: 'g', indexer: 'Idx', title: 'Emma - Jane Austen - read by Juliet Stevenson', seeders: 1, infoHash: 'F6'.repeat(20) }]
  assert.deepEqual(await narratorsFor('title', 1), { names: { 1: ['Juliet Stevenson'] }, missing: false })
})

test('an Edition goes from the Request to Audiobookshelf without LazyLibrarian', async () => {
  const { id, narrator } = await emma()
  assert.equal(narrator, 'Juliet Stevenson')
  await bookSearches()
  assert.deepEqual(states(id), ['A1 active'], 'm4b before mp3')
  await round()
  world.metadata(JULIET)
  await round()
  assert.deepEqual(world.qbitPosts, ['/torrents/add', '/torrents/start A1'], 'one book: every file, and started')
  world.torrents.get(JULIET)!.downloaded = 5
  await round()
  assert.equal(getRequest(id)!.status, 'downloading')
  world.finish(JULIET)
  await round()
  const target = join(roots.library, 'Jane Austen', 'Emma {Juliet Stevenson}')
  assert.deepEqual(readdirSync(target), ['01.m4b', 'cover.jpg', 'metadata.json'])
  assert.deepEqual(JSON.parse(readFileSync(join(target, 'metadata.json'), 'utf8')), { title: 'Emma', narrators: ['Juliet Stevenson'], authors: ['Jane Austen'], publishedYear: '1815' })
  assert.ok(existsSync(join(roots.torrents, JULIET.toLowerCase(), 'Emma/01.m4b')), 'the torrent keeps its files')
  assert.equal(world.scans, 1)
  assert.equal(getRequest(id)!.stuckReason, 'Imported, waiting for Audiobookshelf to show it')
  world.shelf = [{ relPath: 'Jane Austen/Emma {Juliet Stevenson}', media: { metadata: { title: 'Track 1' } } }]
  await round()
  assert.equal(getRequest(id)!.status, 'available')
  assert.deepEqual([world.ll, deletes(), open()], [[], [], []])
  const log = requestLog(id, admin)
  assert.deepEqual(log.map((s) => s.kind).sort(), ['available', 'download', 'grab', 'import', 'library', 'requested', 'search'])
  assert.ok(log.every((s) => s.endedAt))
  assert.match(JSON.stringify(log), /AudioBook Bay/)
  assert.ok(!/AudioBook Bay|M4B|btih|Thompson/.test(JSON.stringify([requestLog(id, mum), safeRequest(getRequest(id)!)])), 'a Requester sees no release')
})

test('the same narrator in the library is Available and not downloaded; another narrator is not it', async () => {
  world.shelf = [{ relPath: 'Jane Austen/Emma', media: { metadata: { title: 'Emma', authorName: 'Jane Austen', narratorName: 'juliet stevenson' } } }]
  assert.equal((await emma()).status, 'available')
  const other = await emma('Emma Thompson')
  assert.equal(other.status, 'requested')
  // asking again is the same Request; without a narrator it is a third one, and the library has the book
  assert.equal((await emma('Emma Thompson')).id, other.id)
  assert.equal((await createRequest(mum, { mediaType: 'audiobook', scope: 'title', id: 1 })).status, 'available')
  assert.equal(listRequests().length, 3)
  await bookSearches()
  assert.deepEqual([...world.torrents.keys()], [EMMA_T])
})

test('only a narrator that was offered, and only for audiobooks', async () => {
  await assert.rejects(emma('Made Up'), /no longer on the list/)
  await assert.rejects(createRequest(mum, { mediaType: 'ebook', scope: 'title', id: 1, narrators: { 1: 'Juliet Stevenson' } }), /only be chosen/)
  assert.equal(listRequests().length, 0)
  const form = new FormData()
  for (const [k, v] of [['mediaType', 'audiobook'], ['scope', 'series'], ['id', '12'], ['book', '1'], ['narrator-1', 'Juliet Stevenson'], ['narrator-2', ''], ['narrator-x', 'y'], ['narrator-__proto__', 'y']]) form.append(k!, v!)
  assert.deepEqual(requestInput(form), { mediaType: 'audiobook', scope: 'series', id: 12, books: [1], narrators: { 1: 'Juliet Stevenson' } })
  form.append('narrator-3', 'x'.repeat(101))
  assert.equal(requestInput(form), null)
})

test('a series pack: only the chosen books\' files, and each is filed when its own are there', async () => {
  pack()
  const { id } = await series({ 1: 'Juliet Stevenson', 2: 'Juliet Stevenson' })
  assert.equal(bookStates(id)[0]!.narrator, 'Juliet Stevenson')
  world.asked = []
  await bookSearches()
  assert.deepEqual(states(id), ['C3 active', 'C3 active'], 'one torrent for both')
  assert.equal(world.qbitPosts.length, 1)
  await round()
  world.metadata(PACK)
  // only the first is asked for at first
  db().prepare("DELETE FROM downloads WHERE id = (SELECT max(id) FROM downloads)").run()
  await round()
  const files = world.torrents.get(PACK)!.files
  assert.deepEqual(files.map((f) => f.priority), [1, 1, 0])
  world.finish(PACK)
  // the second book is found in the torrent that is there: its files are added, the first keeps its own
  mock.timers.tick(MINUTE)
  db().prepare("UPDATE request_books SET next_search_at = 0, phase = 'missing' WHERE position = 2").run()
  await bookSearches()
  await round()
  assert.deepEqual(files.map((f) => f.priority), [1, 1, 1])
  assert.deepEqual(readdirSync(join(roots.library, 'Jane Austen/Austen Novels')), ['Emma {Juliet Stevenson}'])
  world.finish(PACK)
  await round()
  assert.deepEqual(readdirSync(join(roots.library, 'Jane Austen/Austen Novels')), ['Emma {Juliet Stevenson}', 'Persuasion {Juliet Stevenson}'])
  assert.deepEqual(readdirSync(join(roots.library, 'Jane Austen/Austen Novels/Emma {Juliet Stevenson}')), ['01.mp3', '02.mp3', 'metadata.json'])
  assert.deepEqual([deletes(), world.ll], [[], []])
})

test('files that cannot be told apart: a Problem, nothing downloaded or filed', async () => {
  pack()
  world.holds[PACK] = ['Austen/disc a.mp3', 'Austen/disc b.mp3']
  const { id } = await series({ 1: 'Juliet Stevenson' }, [1])
  await bookSearches()
  world.metadata(PACK)
  await round()
  assert.deepEqual(states(id), ['C3 dead'])
  assert.equal(world.torrents.get(PACK)!.state, 'stoppedDL')
  assert.deepEqual(open(), ['files-unclear'])
  assert.deepEqual([readdirSync(roots.library), deletes()], [[], []])
  await bookSearches()
  assert.ok(open().includes('out-of-releases'))
})

test('a dead download is removed and the narrator\'s next best tried; one with a finished file, or not Arrmy\'s, stays', async () => {
  const { id } = await emma()
  await bookSearches()
  for (let i = 0; i < 7; i++) { mock.timers.tick(MINUTE); await tick() }
  assert.deepEqual(deletes(), ['/torrents/delete A1'])
  await bookSearches()
  assert.deepEqual(states(id), ['A1 dead', 'D4 active'], 'never the other narrator')
  world.holds[LOW] = ['E/01.mp3', 'E/02.mp3']
  world.metadata(LOW)
  await round()
  world.torrents.get(LOW)!.files[0]!.progress = 1
  for (let i = 0; i < 17; i++) { mock.timers.tick(MINUTE); await tick() }
  assert.deepEqual(states(id), ['A1 dead', 'D4 dead'])
  assert.equal(deletes().length, 1)
  assert.ok(world.torrents.has(LOW))
  await bookSearches()
  assert.deepEqual(open(), ['out-of-releases'])

  // there before Arrmy asked
  world.torrents.set(EMMA_T, { state: 'metaDL', category: 'books', downloaded: 0, files: [] })
  const other = await emma('Emma Thompson')
  await bookSearches()
  for (let i = 0; i < 7; i++) { mock.timers.tick(MINUTE); await tick() }
  assert.deepEqual(states(other.id), ['B2 dead'])
  assert.ok(world.torrents.has(EMMA_T))
})

test('a dead torrent the Admin also gave as a magnet is never deleted', async () => {
  const { id } = await emma()
  await bookSearches()
  // his own Request with it is over, but the torrent is still his
  const { id: other } = await emma('Emma Thompson')
  db().prepare("INSERT INTO downloads (request_id, state, hash, title, items, grabbed_at, manual) VALUES (?, 'dead', ?, 'x', '[]', 1, 'magnet')").run(other, JULIET)
  for (let i = 0; i < 7; i++) { mock.timers.tick(MINUTE); await tick() }
  assert.deepEqual([states(id), deletes()], [['A1 dead'], []])
  assert.ok(world.torrents.has(JULIET))
})

test('a hostile page is read in no time', () => {
  const fill = (text: string) => text.repeat(Math.ceil(2e6 / text.length))
  for (const text of ['<', '<div', '<script', '<div class="', '<p', 'udp://', 'udp://a', 'Read by (', '(', '&', 'class="postTitle"', 'class="postTitle"><h2><a href="/a/b/">', 'class="postTitle"><h2><a ', '<div class="re-ab">A', 'Info Hash ', 'File Size 1', ' ', '\n']) {
    const page = `class="postTitle"><p>Read by ${fill(text)}`, start = performance.now()
    abbList(page)
    abbDetail(page)
    const took = performance.now() - start
    assert.ok(took < 1000, `${text}: ${Math.round(took)} ms`)
  }
})

test('a folder that is there already is never written to: a Problem, and no other release is tried', async () => {
  const there = join(roots.library, 'Jane Austen', 'Emma {Juliet Stevenson}')
  mkdirSync(there, { recursive: true })
  writeFileSync(join(there, 'mine.m4b'), 'mine')
  const { id } = await emma()
  await bookSearches()
  world.metadata(JULIET)
  await round()
  world.finish(JULIET)
  for (let i = 0; i < 5; i++) await round(11 * MINUTE)
  assert.deepEqual(open(), ['import-failed'])
  assert.match(JSON.stringify(listProblems()[0]!.detail), /holds something else/)
  assert.deepEqual(readdirSync(there), ['mine.m4b'])
  await bookSearches()
  assert.deepEqual(states(id), ['A1 dead'])
  assert.deepEqual(deletes(), [])
})

test('the filer being down only makes it wait', async () => {
  const url = process.env.FILER_URL
  process.env.FILER_URL = 'http://127.0.0.1:9'
  const { id } = await emma()
  await bookSearches()
  world.metadata(JULIET)
  await round()
  world.finish(JULIET)
  for (let i = 0; i < 5; i++) await round(11 * MINUTE)
  assert.match((await stuck()).notices.join(), /filer is not answering/)
  assert.deepEqual([states(id), open()], [['A1 active'], []])
  process.env.FILER_URL = url
  await round()
  assert.ok(existsSync(join(roots.library, 'Jane Austen', 'Emma {Juliet Stevenson}', '01.m4b')))
})

test('nothing for the narrator any more: the waits grow and the Problem names the narrator', async () => {
  await emma()
  world.list = '<p>Not Found</p>' // a page without posts: an empty one counts as no answer
  mock.timers.tick(16 * MINUTE)
  for (const wait of [0, 15, 60, 360, 1440]) {
    assert.deepEqual(open(), [])
    mock.timers.tick(wait * MINUTE)
    await bookSearches()
  }
  assert.deepEqual(open(), ['nothing-found'])
  assert.match(listProblems()[0]!.summary, /Emma read by Juliet Stevenson$/)
})

test('the Admin\'s magnet fills an Edition; an upload is refused; Remove touches nothing', async () => {
  const { id } = await emma()
  await assert.rejects(startUpload(admin, id, { name: 'a.m4b', size: 5, bookId: null }), /magnet link only/)
  world.torrents.set(EMMA_T, { state: 'stalledUP', category: 'mine', downloaded: 1, files: [] })
  world.metadata(EMMA_T)
  world.finish(EMMA_T)
  await addMagnet(admin, id, `magnet:?xt=urn:btih:${EMMA_T}`, null)
  await round()
  await round()
  assert.ok(existsSync(join(roots.library, 'Jane Austen', 'Emma {Juliet Stevenson}', '01.m4b')))
  assert.deepEqual(world.qbitPosts, [], 'its files are the Admin\'s business')
  await removeRequest(admin, id)
  assert.deepEqual([world.ll, world.qbitPosts], [[], []])
})

test('a link of Prowlarr leads to a magnet, and is asked of Prowlarr only', async () => {
  assert.equal((await magnetOf({ link: 'http://evil.example/1/download?apikey=SECRET', infoHash: null }))!.hash, LOW)
  assert.equal(await magnetOf({ link: null, infoHash: null }), null)
  assert.equal(await magnetOf({ link: 'http://prowlarr:9696//evil.example/download', infoHash: null }), null)
  assert.deepEqual(await magnetOf({ link: null, infoHash: LOW }), { hash: LOW, magnet: `magnet:?xt=urn:btih:${LOW}` })
  world.abbDown = true
  world.prowlarr = [{ protocol: 'torrent', guid: 'http://x/?apikey=SECRET', indexer: 'Idx', title: 'Emma - Jane Austen (read by Juliet Stevenson)', seeders: 1, downloadUrl: 'http://prowlarr:9696/1/download?apikey=SECRET' }]
  assert.deepEqual(await narratorsOf({ title: 'Emma', author: 'Jane Austen', position: null, series: null }), ['Juliet Stevenson'])
  const { id } = await emma()
  await bookSearches()
  assert.deepEqual(states(id), ['D4 active'])
  assert.ok(!JSON.stringify([requestLog(id, admin), downloadsOf(id)]).includes('SECRET'))
})

test('migration 010 keeps every Request with all that belongs to it', () => {
  const old = join(dir, 'migrations'), all = 'src/db/migrations', database = new DatabaseSync(':memory:')
  mkdirSync(old)
  for (const f of readdirSync(all).filter((n) => n < '010')) copyFileSync(join(all, f), join(old, f))
  database.exec('PRAGMA foreign_keys = ON')
  migrate(database, old)
  database.exec(`INSERT INTO requests (id, media_type, scope, external_id, title, requested_by, requested_at, asked_at) VALUES (4, 'audiobook', 'title', 1, 'Emma', 'mum', 1, 1), (9, 'movie', 'title', 1, 'Gone', 'mum', 1, 1);
    DELETE FROM requests WHERE id = 9;
    INSERT INTO request_books (id, request_id, work_id, title) VALUES (3, 4, 1, 'Emma');
    INSERT INTO downloads (id, request_id, state, title, items, grabbed_at, manual) VALUES (5, 4, 'active', 'x', '[3]', 1, 'magnet');
    INSERT INTO download_samples VALUES (5, 1, 1, 1, 1);
    INSERT INTO request_steps (request_id, download_id, kind, label, started_at) VALUES (4, 5, 'download', 'd', 1);
    INSERT INTO uploads (request_id, name, size, started_at) VALUES (4, 'a.m4b', 1, 1);
    INSERT INTO problems (kind, request_id, summary, detail, opened_at) VALUES ('k', 4, 's', 'null', 1)`)
  const tables = ['requests', 'request_books', 'downloads', 'download_samples', 'request_steps', 'uploads', 'problems'], read = () => tables.map((t) => database.prepare(`SELECT * FROM ${t}`).all())
  const before = read()
  migrate(database)
  read().forEach((rows, i) => assert.partialDeepStrictEqual(rows, before[i]!, tables[i]))
  assert.equal(database.prepare("INSERT INTO requests (media_type, external_id, narrator, title, requested_by, requested_at, asked_at) VALUES ('audiobook', 1, 'N', 'Emma', 'x', 1, 1)").run().lastInsertRowid, 10)
  assert.throws(() => database.exec("INSERT INTO requests (media_type, external_id, narrator, title, requested_by, requested_at, asked_at) VALUES ('audiobook', 1, 'n', 'Emma', 'x', 1, 1)"), /UNIQUE/)
  assert.deepEqual(database.prepare('PRAGMA foreign_key_check').all(), [])
  database.close()
})
