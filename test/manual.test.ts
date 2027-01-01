import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { registerHooks } from 'node:module'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, mock, test } from 'node:test'
import type { Account } from '../src/lib/accounts.ts'
import { auditLog } from '../src/lib/audit.ts'
import { db } from '../src/lib/db.ts'
import { bookFolder, chooseFiles, cleanMagnet, fits, magnetHash, safeName, unmatchedFolder } from '../src/lib/manual/rules.ts'
import { sweepUploads } from '../src/lib/manual/uploads.ts'
import { listProblems } from '../src/lib/problems.ts'
import { bookSearches } from '../src/lib/requests/books.ts'
import { createRequest, getRequest, requestLog, tryAnotherRelease } from '../src/lib/requests/index.ts'
import { checkSoon, tick } from '../src/lib/requests/loop.ts'
import { booksOf, downloadsOf } from '../src/lib/requests/store.ts'

// Next's request functions only work inside its server
const jar = new Map<string, { value: string }>()
Object.assign(globalThis, { fakes: {
  cookies: async () => ({ get: (n: string) => jar.get(n), set: (n: string, value: string) => jar.set(n, { value }), delete: (n: string) => jar.delete(n) }),
  headers: async () => new Headers({ 'x-forwarded-for': '192.168.16.20', 'x-forwarded-proto': 'http' }),
  redirect: (to: string) => { throw new Error(`redirect ${to}`) }, notFound: () => { throw new Error('not found') }, refresh: () => {},
} })
registerHooks({
  resolve: (specifier, context, next) => /^next\/(headers|navigation|cache)$/.test(specifier)
    ? { url: 'data:text/javascript,export const { cookies, headers, redirect, notFound, refresh } = globalThis.fakes', shortCircuit: true }
    : next(specifier, context),
})
const { startSession } = await import('../src/lib/auth/session.ts')
const { createRequester } = await import('../src/lib/accounts.ts')
const route = await import('../src/app/api/requests/[id]/upload/route.ts')
const { addMagnetAction } = await import('../src/app/requests/manual-actions.ts')
const { addMagnet } = await import('../src/lib/manual/index.ts')

const admin: Account = { id: 1, username: 'Boss', role: 'admin' }
const HASH = 'AB'.repeat(20), LINK = `magnet:?xt=urn:btih:${HASH}&tr=${encodeURIComponent('udp://tracker.example.org:80/announce?passkey=SECRET')}`
const dir = mkdtempSync(join(tmpdir(), 'arrmy-')), uploads = join(dir, 'uploads')
// the free ebook sites are never reached from tests
Object.assign(process.env, {
  FADEDPAGE_URL: 'http://127.0.0.1:9', GUTENBERG_URL: 'http://127.0.0.1:9',
  ARRMY_DB: join(dir, 'arrmy.db'), SESSION_SECRET: 'x'.repeat(32), ADMIN_USERNAME: 'Boss', ADMIN_PASSWORD: 'first password', RADARR_API_KEY: 'k', SONARR_API_KEY: 'k',
  QBIT_PASSWORD: 'q', LAZYLIBRARIAN_API_KEY: 'k', ABS_API_KEY: 'k', PLEX_TOKEN: '', UPLOADS_DIR: uploads, UPLOAD_MAX_GB: '1',
})
mock.timers.enable({ apis: ['Date'], now: Date.now() })
const servers: Server[] = []
after(() => {
  for (const s of servers) s.close()
  db().close()
  rmSync(dir, { recursive: true })
})

type Call = { method: string; path: string; query: URLSearchParams; form: URLSearchParams; data: any }
async function serve(handle: (call: Call) => unknown): Promise<string> {
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (d) => (body += d)).on('end', () => {
      const url = new URL(req.url!, 'http://x')
      let answer: unknown
      try {
        answer = handle({ method: req.method!, path: url.pathname.replace(/^\/api\/v[23]/, ''), query: url.searchParams, form: new URLSearchParams(body), data: /^[{[]/.test(body) ? JSON.parse(body) : null })
      } catch (error) {
        console.error(error)
        res.statusCode = 500
      }
      res.setHeader('Set-Cookie', 'SID=abc; path=/')
      res.end(typeof answer === 'string' ? answer : JSON.stringify(answer ?? null))
    })
  })
  servers.push(server)
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

/** Radarr, Sonarr, qBittorrent, LazyLibrarian and Audiobookshelf, as far as the Admin's own files need them. */
class World {
  library: any[] = []
  episodes = [1, 2].map((n) => ({ id: 100 + n, seasonNumber: 1, episodeNumber: n, airDateUtc: '2020-01-01T00:00:00Z', hasFile: false, monitored: true }))
  /** What lies in a torrent's folder. */
  files: { path: string; size: number; episodes?: number[]; rejections?: string[] }[] = []
  history: any[] = []
  commands: any[] = []
  imports = true
  torrents: any[] = []
  torrentFiles: string[] = []
  adds: Record<string, string>[] = []
  deletes = 0
  books: any[] = []
  bookImports: string[] = []
  grabs: any[] = []
  searches = 0
  shelf: any[] = []
  arr = (tv: boolean) => ({ method, path, query, data }: Call): unknown => {
    const base = tv ? '/series' : '/movie'
    const title = tv ? { title: 'Show', year: 2020, tvdbId: 55, status: 'ended', seasons: [{ seasonNumber: 1, monitored: true }] } : { title: 'Film', year: 2020, tmdbId: 603 }
    if (path === '/qualityprofile') return [{ id: 9, name: 'Arrmy' }]
    if (path === '/movie/lookup/tmdb') return title
    if (path === `${base}/lookup`) return [title]
    if (path === base && method === 'GET') return this.library
    if (path === base) return this.library.push({ ...data, id: 7, isAvailable: true }), {}
    if (path.startsWith(`${base}/`)) return {}
    if (path === '/episode') return this.episodes
    if (path === '/episode/monitor') return {}
    if (path === '/queue') return { records: [] }
    if (path === '/release') return []
    if (path.startsWith('/history/')) return this.history
    if (path.startsWith('/command/')) return { status: 'completed' }
    if (path === '/manualimport' && method === 'GET') {
      assert.ok(!query.has('movieId') && !query.has('seriesId'), 'with an id Radarr and Sonarr list the library instead')
      const folder = query.get('folder')!
      return (existsSync(folder) ? readdirSync(folder).map((name) => ({ path: `${folder}/${name}`, size: 5 })) : this.files).map((f) => ({ path: f.path, size: f.size, quality: { quality: { id: 1 } }, languages: [] }))
    }
    if (path === '/manualimport') {
      return data.map((f: any) => {
        assert.equal(tv ? f.seriesId : f.movieId, 7)
        const known = this.files.find((x) => x.path === f.path)
        return { ...f, episodes: this.episodes.filter((e) => known?.episodes?.includes(e.id)), rejections: (known?.rejections ?? []).map((reason) => ({ reason })) }
      })
    }
    if (path === '/command') {
      this.commands.push(data)
      if (this.imports) {
        for (const f of data.files) {
          this.history.push({ eventType: 'downloadFolderImported', date: new Date().toISOString(), data: { droppedPath: f.path, importedPath: '/data/media/x.mkv' }, languages: [] })
          if (data.importMode === 'move') unlinkSync(f.path)
          if (tv) for (const e of this.episodes) e.hasFile ||= f.episodeIds.includes(e.id)
          else Object.assign(this.library[0], { hasFile: true, movieFile: { id: 1, path: '/data/media/x.mkv' } })
        }
      }
      return { id: 5 }
    }
    throw new Error(`${method} ${path}`)
  }
  qbit = ({ path, query, form }: Call): unknown => {
    if (path === '/auth/login') return 'Ok.'
    if (path === '/transfer/info') return { connection_status: 'connected' }
    if (path === '/torrents/info') return this.torrents.filter((t) => query.get('hashes')!.split('|').includes(t.hash))
    if (path === '/torrents/files') return this.torrentFiles.map((name) => ({ name }))
    if (path === '/torrents/delete') return this.deletes++, ''
    if (path === '/torrents/add') {
      this.adds.push(Object.fromEntries(form))
      this.torrent({ category: form.get('category') })
      return 'Ok.'
    }
    throw new Error(path)
  }
  torrent(values: object) {
    this.torrents = [{ hash: HASH.toLowerCase(), name: 'Nonsense', state: 'metaDL', category: 'movies', progress: 0, downloaded: 0, size: 0, dlspeed: 0, num_seeds: 0, num_leechs: 0, has_metadata: false,
      content_path: '/data/torrents/x/Nonsense', save_path: '/data/torrents/books', ...this.torrents[0], ...values }]
  }
  finish = () => this.torrent({ state: 'stalledUP', progress: 1, downloaded: 9, size: 9, has_metadata: true })
  ll = ({ form }: Call): unknown => {
    const cmd = form.get('cmd')!, id = form.get('id')!
    if (cmd === 'getAllBooks') return this.books
    if (cmd === 'getHistory') return this.grabs
    if (cmd === 'queueBook') return 'OK'
    if (cmd === 'searchBook') {
      this.searches++ // the same torrent each time, from another indexer
      this.grabs.push({ BookID: id, NZBurl: `u${this.searches}`, NZBtitle: 'Austen', NZBprov: `Idx${this.searches}`, NZBmode: 'torrent', AuxInfo: form.get('type'), DownloadID: HASH.toLowerCase(), Status: 'Snatched' })
      return 'OK'
    }
    if (cmd === 'readCFG') return form.get('name') === 'EBOOK_TYPE' ? '[epub, mobi, pdf]' : '[mp3, m4b]'
    if (cmd === 'addBook') return this.books.push({ BookID: id, BookName: id === 'OL1W' ? 'Emma' : 'Persuasion', AuthorName: 'Jane Austen', Status: 'Skipped', AudioStatus: 'Skipped' }), 'true'
    if (cmd === 'importBook') {
      this.bookImports.push(`${id} ${form.get('library')} ${form.get('dir')}`)
      if (this.imports) this.books.find((b) => b.BookID === id)![form.get('library') === 'Audio' ? 'AudioStatus' : 'Status'] = 'Open'
      else if (existsSync(form.get('dir')!)) renameSync(form.get('dir')!, `${form.get('dir')}.fail`)
      return this.imports
    }
    throw new Error(cmd)
  }
}
let world = new World()
process.env.RADARR_URL = await serve((c) => world.arr(false)(c))
process.env.SONARR_URL = await serve((c) => world.arr(true)(c))
process.env.QBIT_URL = await serve((c) => world.qbit(c))
process.env.LAZYLIBRARIAN_URL = await serve((c) => world.ll(c))
process.env.ABS_URL = await serve(({ path }) => (path === '/api/libraries' ? { libraries: [{ id: 'a', mediaType: 'book', folders: [{ fullPath: '/audiobooks' }] }] } : { results: world.shelf }))
process.env.KAVITA_URL = await serve(({ path }) => (path.includes('login') ? { apiKey: 'x' } : path.includes('libraries') ? [] : { series: [] }))
const WORKS = [1, 2].map((n) => ({ key: `/works/OL${n}W`, title: ['Emma', 'Persuasion'][n - 1], author_key: ['OL7A'], author_name: ['Jane Austen'], edition_count: 9, first_publish_year: 1815 }))
process.env.OPENLIBRARY_URL = await serve(({ path, query }) => {
  if (path.startsWith('/authors/')) return { name: 'Jane Austen' }
  const one = /key:"([^"]+)"/.exec(query.get('q')!)?.[1]
  return { docs: one ? WORKS.filter((w) => w.key === one) : WORKS }
})

beforeEach(async () => {
  world = new World()
  db().exec('DELETE FROM problems; DELETE FROM requests; DELETE FROM uploads; DELETE FROM audit_log')
  rmSync(uploads, { recursive: true, force: true })
  mkdirSync(uploads)
  jar.clear()
  await startSession('Boss', 'first password')
})
const film = async () => (await createRequest(admin, { mediaType: 'movie', tmdbId: 603 })).id
const round = async (ms = 30_000) => { mock.timers.tick(ms); checkSoon(); await tick() }
const labels = (id: number) => requestLog(id, admin).map((s) => s.label)

async function call(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', id: number | string, body?: BodyInit, { query = '', origin = 'http://arrmy' } = {}) {
  const request = new Request(`http://arrmy/api/requests/${id}/upload${query}`, { method, body, headers: { origin, host: 'arrmy' } })
  const response = await route[method](request, { params: Promise.resolve({ id: String(id) }) })
  return [response.status, await response.json()] as [number, any]
}
const start = (id: number, name: string, size: number, book?: string) => call('POST', id, JSON.stringify({ name, size, book }))
async function upload(id: number, name: string, content = 'hello', book?: string) {
  assert.deepEqual(await start(id, name, content.length, book), [200, { received: 0 }])
  assert.equal((await call('PUT', id, content, { query: '?offset=0' }))[0], 200)
  assert.deepEqual(await call('PATCH', id), [200, { ok: true }])
}

test('magnet links: only one torrent by its hash, and nothing of the link but its public trackers', () => {
  assert.equal(magnetHash(`magnet:?dn=x&xt=urn:btih:${HASH.toLowerCase()}`), HASH)
  assert.equal(magnetHash('magnet:?xt=urn:btih:VPK3XK5LXOV3XK5LXOV3XK5LXOV3XK5L')?.length, 40)
  assert.equal(magnetHash('magnet:?xt=urn:btih:' + 'A'.repeat(31) + 'B'), '0'.repeat(39) + '1')
  for (const bad of ['', HASH, `http://x/?xt=urn:btih:${HASH}`, 'magnet:?xt=urn:btih:abc', `magnet:?xt=urn:btih:${HASH}00`, `magnet:?xt=urn:btih:${HASH}&xt=urn:btih:${'CD'.repeat(20)}`]) assert.equal(magnetHash(bad), null, bad)
  const tr = (t: string) => `&tr=${encodeURIComponent(t)}`
  assert.equal(cleanMagnet(`${LINK}&ws=http://radarr:7878/&xs=http://evil.example.com/${tr('http://radarr:7878/x')}${tr('http://192.168.16.3/x')}${['a.localhost', 'nas.local', 'box.LAN', 'x.internal', '1.0.0.127.in-addr.arpa', 'localhost', '10.0.0.1', '169.254.1.1', '[::1]', '[fe80::1]', '[fd00::1]'].map((h) => tr(`udp://${h}:80/x`) + tr(`http://${h}/x`)).join('')}${tr('file:///etc/passwd')}${tr('udp://a.example.com:1\nhttp://b')}`, HASH), LINK)
})

test('file names: a plain name with an extension of the kind', () => {
  assert.equal(safeName('..\\..\\etc/passwd/../ .Film: 2020.MKV', 'movie'), 'Film 2020.mkv')
  assert.ok(Buffer.byteLength(safeName(`${'é'.repeat(300)}.mkv`, 'tv')) < 200)
  assert.throws(() => safeName('film.srt', 'movie'), /Bazarr/)
  for (const [name, type] of [['film.exe', 'movie'], ['book.epub', 'audiobook'], ['.mkv', 'movie'], ['mkv', 'movie'], ['a.mkv/..', 'movie']] as const) assert.throws(() => safeName(name, type), /./, name)
})

test('what LazyLibrarian is handed: one folder of the torrent\'s own', () => {
  assert.deepEqual(bookFolder(['Emma/emma.epub', 'Emma/cover.jpg'], 'ebook', ['epub']), { folder: 'Emma' })
  assert.deepEqual(bookFolder(['Emma/m4b/1.m4b', 'Emma/emma.pdf'], 'audiobook', ['m4b']), { folder: 'Emma/m4b' })
  for (const files of [['emma.epub'], ['Emma/a.txt'], ['Emma/a.epub', 'Emma/x/b.epub'], ['Emma/a.epub', 'Emma/a.mp3'], ['Emma.unpack/a.epub'], ['../x/a.epub']]) assert.ok('refused' in bookFolder(files, 'ebook', ['epub']), files.join())
})

test('10 GB stay free, beside what other uploads still have to write', () => {
  assert.ok(fits(30e9, 5e9, 15e9))
  assert.ok(!fits(30e9, 6e9, 15e9))
})

test('which files go in: no samples, nothing unknown, and no better file replaced', () => {
  const file = (path: string, size: number, more = {}) => ({ path, size, ready: true, items: [1], hasFile: false, reasons: [] as string[], ...more })
  const { chosen, skipped } = chooseFiles([file('/x/small.mkv', 1), file('/x/big.mkv', 9, { reasons: ['Quality is not wanted'] }), file('/x/s.mkv', 10, { reasons: ['Sample'] })], true)
  assert.deepEqual([chosen.map((f) => f.path), skipped.map((s) => s.file)], [['/x/big.mkv'], ['s.mkv', 'small.mkv']])
  assert.deepEqual(chooseFiles([file('/x/a.mkv', 1, { items: [] }), file('/x/b.mkv', 1, { items: [2], hasFile: true, reasons: ['Not an upgrade'] })], false).chosen, [])
})

test('a magnet fills this movie whatever it is called, by copy, and its link is kept nowhere', async () => {
  const id = await film()
  const form = new FormData()
  for (const [k, v] of Object.entries({ id: String(id), magnet: ` ${LINK} ` })) form.set(k, v)
  assert.match((await addMagnetAction(undefined, form))!, /^Added/)
  assert.deepEqual(world.adds, [{ urls: LINK, category: 'movies', autoTMM: 'true' }])
  assert.match((await addMagnetAction(undefined, form))!, /already follows/)
  assert.equal(getRequest(id)!.status, 'downloading')
  world.files = [{ path: '/data/torrents/x/Nonsense/a.mkv', size: 9 }]
  world.finish()
  await round()
  const [command] = world.commands
  assert.deepEqual([command.name, command.importMode, command.files.map((f: any) => [f.path, f.movieId, f.downloadId])], ['ManualImport', 'copy', [['/data/torrents/x/Nonsense/a.mkv', 7, HASH]]])
  assert.deepEqual(downloadsOf(id).map((d) => [d.state, d.title]), [['imported', 'Nonsense']])
  await round()
  assert.equal(getRequest(id)!.status, 'available')
  assert.ok(labels(id).includes('Magnet added by the Admin'))
  const everything = JSON.stringify([requestLog(id, admin), auditLog(), listProblems(true), db().prepare('SELECT * FROM downloads').all()])
  assert.ok(everything.includes(HASH) && !everything.includes('SECRET') && !everything.includes('magnet:'))
  assert.deepEqual([world.deletes, auditLog().filter((a) => a.action === 'Magnet added').length], [0, 1])
})

test('a dead magnet is never swapped or deleted: a Problem says so, until the Admin takes it out of qBittorrent', async () => {
  const id = await film()
  await addMagnet(admin, id, LINK, null)
  for (let i = 0; i < 20; i++) await round(60_000)
  await tryAnotherRelease(admin, id)
  await round()
  assert.deepEqual([listProblems().map((p) => p.kind), world.deletes, downloadsOf(id)[0]!.state], [['download-stuck'], 0, 'active'])
  world.torrent({ state: 'downloading', has_metadata: true, downloaded: 5, size: 9, progress: 0.5 })
  await round()
  assert.deepEqual(listProblems(), [])
  world.torrents = []
  for (let i = 0; i < 6; i++) await round()
  assert.equal(downloadsOf(id)[0]!.state, 'dead')
  assert.ok(labels(id).some((l) => /removed from qBittorrent/.test(l)))
})

test('a torrent qBittorrent already has is attached, not added; episodes Sonarr cannot tell are reported', async () => {
  const { id } = await createRequest(admin, { mediaType: 'tv', tvdbId: 55 })
  world.torrent({ category: 'mine' })
  world.finish()
  assert.match(await addMagnet(admin, id, LINK, null), /already has/)
  assert.deepEqual(world.adds, [])
  world.files = [{ path: '/x/one.mkv', size: 1, episodes: [101] }, { path: '/x/extra.mkv', size: 1 }]
  // under the torrent's own path
  for (const f of world.files) f.path = `/data/torrents/x/Nonsense${f.path.slice(2)}`
  await round()
  assert.deepEqual(world.commands[0].files.map((f: any) => [f.seriesId, f.episodeIds]), [[7, [101]]])
  assert.match(JSON.stringify(requestLog(id, admin)), /extra\.mkv.*does not know which episode/)
  await round()
  assert.equal(getRequest(id)!.status, 'requested', 'the other episode is still to come')
})

test('an upload in parts goes on after a broken one, is moved into this movie, and leaves nothing behind', async () => {
  const id = await film()
  assert.deepEqual(await start(id, '../My Film.mkv', 10), [200, { received: 0 }])
  assert.deepEqual(await call('PUT', id, 'hello', { query: '?offset=0' }), [200, { received: 5 }])
  assert.deepEqual((await call('PUT', id, 'again', { query: '?offset=0' }))[1].received, 5)
  assert.equal((await call('PATCH', id))[0], 409)
  assert.deepEqual(await start(id, 'My Film.mkv', 10), [200, { received: 5 }])
  assert.equal((await start(id, 'Other.mkv', 10))[0], 409)
  assert.equal((await call('PUT', id, 'world and more', { query: '?offset=5' }))[0], 413)
  const [folder] = readdirSync(join(uploads, String(id)))
  const part = join(uploads, String(id), folder!, 'My Film.mkv.part')
  assert.deepEqual(await call('PUT', id, 'world', { query: '?offset=5' }), [200, { received: 10 }])
  assert.equal(readFileSync(part, 'utf8'), 'helloworld')
  assert.deepEqual(await call('PATCH', id), [200, { ok: true }])
  assert.equal(world.commands.length, 0)
  await round()
  assert.deepEqual([world.commands[0].importMode, world.commands[0].files[0].movieId], ['move', 7])
  assert.deepEqual(readdirSync(uploads), [])
  await round()
  assert.equal(getRequest(id)!.status, 'available')
  assert.match(auditLog().find((a) => a.action === 'File uploaded')!.detail!, /"file":"My Film\.mkv","size":10/)
})

test('a file the app refuses stays, and the Problem says where and why', async () => {
  const id = await film()
  world.imports = false
  await upload(id, 'Film.mkv')
  await round()
  const [problem] = listProblems(), at = (problem!.detail as { at: string }).at
  assert.equal(problem!.kind, 'import-failed')
  assert.deepEqual(readdirSync(at), ['Film.mkv'])
  assert.equal(downloadsOf(id)[0]!.state, 'dead')
})

test('only the Admin, from Arrmy\'s own pages, and only what fits', async () => {
  const id = await film()
  assert.equal((await call('POST', id, '{}', { origin: 'http://evil.example' }))[0], 403)
  assert.equal((await start(id, 'x.exe', 5))[0], 400)
  assert.equal((await start(id, 'x.mkv', 2e9))[0], 413)
  assert.equal((await start(id, 'x.mkv', 1.5))[0], 400)
  assert.equal((await call('POST', '../1', '{}'))[0], 404)
  assert.equal((await call('PUT', id, 'x', { query: '?offset=0' }))[0], 404)
  await createRequester('Boss', 'sam', 'sams password')
  jar.clear()
  assert.equal((await start(id, 'x.mkv', 5))[0], 401)
  await startSession('sam', 'sams password')
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) assert.equal((await call(method, id, '{}'))[0], 403, method)
  await assert.rejects(addMagnetAction(undefined, new FormData()), /not found/)
  assert.deepEqual(readdirSync(uploads), [])
  db().exec("DELETE FROM accounts WHERE username = 'sam'")
})

test('Arrmy\'s container writes to no other folder of the media drive', () => {
  const compose = readFileSync('docker-compose.yml', 'utf8').replaceAll('\r', ''), service = compose.slice(compose.indexOf('\n  arrmy:'), compose.indexOf('\n  gluetun:'))
  assert.deepEqual([...service.matchAll(/- \$\{DATA_DIR:\?\}(\S*)/g)].map((m) => m[1]), [':/data:ro', '/uploads:/data/uploads'])
})

test('cancelling, and a day without a part, remove only the .part file', async () => {
  const id = await film()
  await start(id, 'a.mkv', 9)
  assert.deepEqual(await call('DELETE', id), [200, { ok: true }])
  assert.deepEqual(readdirSync(uploads), [])
  await start(id, 'a.mkv', 9)
  const folder = join(uploads, String(id), readdirSync(join(uploads, String(id)))[0]!)
  writeFileSync(join(folder, 'keep.mkv'), 'x')
  await sweepUploads()
  assert.equal(readdirSync(folder).length, 2)
  const old = new Date(Date.now() - 25 * 3_600_000)
  utimesSync(join(folder, 'a.mkv.part'), old, old)
  mock.timers.tick(25 * 3_600_000)
  utimesSync(join(folder, 'a.mkv.part'), old, old)
  await sweepUploads()
  assert.deepEqual(readdirSync(folder), ['keep.mkv'])
  assert.equal(db().prepare('SELECT count(*) n FROM uploads').get()!.n, 0)
})

test('an uploaded audiobook is filed as the chosen book; one the library has is refused', async () => {
  const { id } = await createRequest(admin, { mediaType: 'audiobook', scope: 'author', id: 7 })
  const [emma] = booksOf(id)
  assert.match((await start(id, 'Emma.m4b', 5))[1].error, /Choose which book/)
  assert.match((await start(id, 'Emma.flac', 5, String(emma!.id)))[1].error, /only set to file mp3, m4b/)
  await upload(id, 'Emma.m4b', 'hello', String(emma!.id))
  await round()
  assert.match(world.bookImports[0]!, /^OL1W Audio .*uploads/)
  await round()
  assert.equal(downloadsOf(id)[0]!.state, 'imported')
  assert.deepEqual(readdirSync(uploads), [])
  assert.match((await start(id, 'Emma.m4b', 5, String(emma!.id)))[1].error, /already has this book/)
})

test('a book that came into the library meanwhile is not overwritten', async () => {
  const { id } = await createRequest(admin, { mediaType: 'audiobook', scope: 'title', id: 1 })
  await upload(id, 'Emma.m4b')
  world.shelf = [{ relPath: 'Jane Austen/Emma', media: { metadata: { title: 'Emma', authorName: 'Jane Austen' } } }]
  await round()
  assert.deepEqual(world.bookImports, [])
  const [d] = downloadsOf(id)
  assert.deepEqual([d!.state, readdirSync(d!.path!)], ['dead', ['Emma.m4b']])
  assert.match(d!.reason!, /already has this book/)
})

test('the folder of a book LazyLibrarian could not match', () => {
  const pick = (files: string[], type: 'ebook' | 'audiobook' = 'ebook') => unmatchedFolder(files, type, type === 'ebook' ? ['epub', 'mobi', 'pdf'] : ['mp3', 'm4b'], 'Frankenstein or The Modern Prometheus')
  const editions = ['S/Frankenstein [ed. Robinson]/a.epub', 'S/Frankenstein [ed. Karbiener]/a.epub', 'S/Frankenstein [ed. Karbiener]/a.jpg', 'S/Frankenstein [ed. Abbot]/a.pdf']
  assert.equal(pick(editions), 'S/Frankenstein [ed. Karbiener]')
  assert.equal(pick(['S/any.pdf']), 'S')
  assert.equal(pick(['S/A Last Man/a.epub', 'S/Frankenstein/a.pdf']), 'S/Frankenstein', 'not another book of a pack')
  for (const files of [['a.epub'], ['S/a.txt'], ['S/Lodore/a.epub', 'S/Valperga/a.epub'], ['../a.epub']]) assert.equal(pick(files), null, files.join())
  assert.equal(pick(['S/CD1/1.mp3', 'S/CD2/1.mp3'], 'audiobook'), 'S')
  assert.equal(pick(['S/mp3/1.mp3', 'S/cover.jpg'], 'audiobook'), 'S/mp3')
  assert.equal(pick(['S/intro.mp3', 'S/CD1/1.mp3'], 'audiobook'), null, 'only the intro would be filed')
})

/** LazyLibrarian grabbed a torrent of three editions, and its postprocessor could not match it. */
async function unmatched() {
  const { id } = await createRequest(admin, { mediaType: 'ebook', scope: 'title', id: 1 })
  await bookSearches()
  world.torrent({ category: 'books' })
  world.torrentFiles = ['Austen/Emma [ed. B]/e.epub', 'Austen/Emma [ed. A]/e.epub', 'Austen/Emma [ed. C]/e.pdf']
  world.finish()
  Object.assign(world.grabs[0], { Status: 'Failed', DLResult: 'matching: No matches' })
  return id
}

test('a finished book LazyLibrarian could not match is filed by Arrmy', async () => {
  const id = await unmatched()
  await round()
  assert.deepEqual(world.bookImports, ['OL1W eBook /data/torrents/books/Austen/Emma [ed. A]'])
  await round()
  assert.deepEqual([downloadsOf(id).map((d) => d.state), world.bookImports.length, world.searches, world.deletes], [['imported'], 1, 1, 0])
  assert.ok(labels(id).includes('Arrmy filed it itself'))
  assert.ok(!labels(id).some((l) => /trying another/.test(l)))
})

test('when that fails too another is searched, and the same torrent again counts as nothing found', async () => {
  const id = await unmatched()
  world.imports = false
  await round()
  assert.equal(downloadsOf(id)[0]!.state, 'dead')
  assert.ok(labels(id).some((l) => /trying another/.test(l)))
  await bookSearches()
  await round()
  assert.deepEqual([world.searches, downloadsOf(id).length, world.bookImports.length], [2, 1, 1])
  await bookSearches()
  assert.equal(world.searches, 2, 'the backoff holds')
  assert.equal(booksOf(id)[0]!.empty_searches, 1)
  assert.deepEqual(listProblems().map((p) => p.kind), ['out-of-releases'])
})

test('a download that failed by itself is not imported', async () => {
  const id = await unmatched()
  world.grabs[0].DLResult = 'Austen extension exe'
  await round()
  assert.deepEqual([world.bookImports, downloadsOf(id)[0]!.state], [[], 'dead'])
})

test('an ebook magnet: a folder of its own, and what LazyLibrarian refuses is told and left alone', async () => {
  const { id } = await createRequest(admin, { mediaType: 'ebook', scope: 'title', id: 1 })
  await addMagnet(admin, id, LINK, null)
  assert.deepEqual([world.adds[0]!.category, world.adds[0]!.contentLayout], ['books', 'Subfolder'])
  world.torrentFiles = ['Emma/emma.epub']
  world.finish()
  world.imports = false
  await round()
  assert.deepEqual(world.bookImports, ['OL1W eBook /data/torrents/books/Emma'])
  assert.deepEqual([listProblems().map((p) => p.kind), downloadsOf(id)[0]!.state, world.deletes], [['import-failed'], 'dead', 0])
})

test('an ebook upload LazyLibrarian refuses is found where the Problem says', async () => {
  const { id } = await createRequest(admin, { mediaType: 'ebook', scope: 'title', id: 1 })
  world.imports = false
  await upload(id, 'Emma.epub')
  await round()
  assert.deepEqual(readdirSync((listProblems()[0]!.detail as { at: string }).at), ['Emma.epub'])
})
