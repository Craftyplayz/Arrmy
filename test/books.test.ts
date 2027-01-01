import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { after, beforeEach, mock, test } from 'node:test'
import type { Account } from '../src/lib/accounts.ts'
import { db } from '../src/lib/db.ts'
import { listProblems } from '../src/lib/problems.ts'
import { forgetCatalog } from '../src/lib/books/gutenberg.ts'
import { BOX_SET, seriesBooks } from '../src/lib/books/hardcover.ts'
import { bookSearches } from '../src/lib/requests/books.ts'
import { bookStates, createRequest, findGroups, getRequest, releasesFor, removeRequest, requestLog, searchAgain, stuck, tryAnotherRelease } from '../src/lib/requests/index.ts'
import { checkSoon, tick } from '../src/lib/requests/loop.ts'
import { downloadsOf } from '../src/lib/requests/store.ts'

const admin: Account = { id: 1, username: 'boss', role: 'admin' }
const mum: Account = { id: 2, username: 'mum', role: 'requester' }
const MINUTE = 60_000, HASH = 'AB'.repeat(20)

const dir = mkdtempSync(join(tmpdir(), 'arrmy-'))
Object.assign(process.env, {
  ARRMY_DB: join(dir, 'arrmy.db'), SESSION_SECRET: 's', RADARR_API_KEY: 'k', SONARR_API_KEY: 'k', QBIT_PASSWORD: 'q', LAZYLIBRARIAN_API_KEY: 'k',
  ABS_API_KEY: 'k', HARDCOVER_TOKEN: 'Bearer t', ADMIN_USERNAME: 'boss', ADMIN_PASSWORD: 'password1', UPLOADS_DIR: join(dir, 'uploads'),
})
mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-31T12:00:00Z') })
const servers: Server[] = []
after(() => {
  for (const s of servers) s.close()
  db().close()
  rmSync(dir, { recursive: true })
})

type Call = { method: string; path: string; query: URLSearchParams; form: URLSearchParams; data: any; headers: Record<string, unknown> }
async function serve(handle: (call: Call) => unknown): Promise<string> {
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (d) => (body += d))
    req.on('end', () => {
      const url = new URL(req.url!, 'http://x')
      let answer: unknown
      try {
        answer = handle({ method: req.method!, path: url.pathname, query: url.searchParams, form: new URLSearchParams(body), data: body.startsWith('{') ? JSON.parse(body) : null, headers: req.headers })
      } catch (error) {
        console.error(error)
        res.statusCode = 500
      }
      res.setHeader('Set-Cookie', 'SID=abc; path=/')
      res.end(typeof answer === 'string' || Buffer.isBuffer(answer) ? answer : JSON.stringify(answer ?? null))
    })
  })
  servers.push(server)
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

const WORKS = [
  { key: '/works/OL1W', title: 'Emma', author_key: ['OL7A'], author_name: ['Jane Austen'], edition_count: 9, first_publish_year: 1815, cover_i: 3 },
  { key: '/works/OL2W', title: 'Persuasion', author_key: ['OL7A'], author_name: ['Jane Austen'], edition_count: 9, first_publish_year: 1817 },
  { key: '/works/OL3W', title: 'Sanditon', author_key: ['OL7A'], author_name: ['Jane Austen'], edition_count: 1, first_publish_year: 2999 },
]

/** LazyLibrarian, Audiobookshelf, Kavita and qBittorrent, as far as books need them. */
class World {
  books: any[] = []
  history: any[] = []
  commands: string[] = []
  /** What the next searches find. */
  finds: any[] = []
  shelf: any[] = []
  absCalls: string[] = []
  kavita: string[] = []
  kavitaScans = 0
  torrents: any[] = []
  qbitPosts: string[] = []
  /** What FadedPage's title search answers. */
  faded: any[] = []
  gutenberg = 'Text#,Type,Issued,Title,Language,Authors\n'
  imported: string[] = []
  ll = ({ form }: Call): unknown => {
    const cmd = form.get('cmd')!, id = form.get('id')!, book = this.books.find((b) => b.BookID === id)
    if (!cmd.startsWith('get')) this.commands.push([cmd, id, form.get('type')].filter(Boolean).join(' '))
    const column = form.get('type') === 'AudioBook' ? 'AudioStatus' : 'Status'
    if (cmd === 'getVersion') return { current_version: '1' }
    if (cmd === 'getAllBooks') return this.books
    if (cmd === 'getHistory') return this.history
    if (cmd === 'addBook') {
      const w = WORKS.find((x) => x.key.endsWith(`/${id}`))!
      return this.books.push({ BookID: id, BookName: w.title, AuthorName: 'Jane Austen', Status: 'Skipped', AudioStatus: 'Skipped' }), 'true'
    }
    if (cmd === 'queueBook') return (book[column] = 'Wanted'), 'OK'
    if (cmd === 'unqueueBook') return (book[column] = 'Skipped'), 'OK'
    if (cmd === 'forceProcess') return 'OK'
    if (cmd === 'readCFG') return '[epub, mobi, pdf]'
    if (cmd === 'importBook') return this.imported.push(form.get('dir')!), 'true'
    if (cmd === 'searchBook') {
      const found = this.finds.shift()
      if (found) {
        this.history.push({ BookID: id, NZBurl: 'http://indexer/?apikey=SECRET', NZBtitle: 'Emma-GROUP', NZBprov: 'Idx', NZBsize: '2', NZBmode: 'torrent', AuxInfo: form.get('type'), DownloadID: HASH.toLowerCase(), Status: 'Snatched', ...found })
        if (!found.Status) book[column] = 'Snatched'
      }
      return 'OK'
    }
    throw new Error(cmd)
  }
  abs = ({ method, path }: Call): unknown => {
    this.absCalls.push(`${method} ${path}`)
    if (path === '/api/libraries') {
      return { libraries: [
        { id: 'b', name: 'Books', mediaType: 'book', folders: [{ fullPath: '/books' }] }, { id: 'a', name: 'AudioBooks', mediaType: 'book', folders: [{ fullPath: '/audiobooks' }] },
        { id: 'p', name: 'Podcasts', mediaType: 'podcast', folders: [{ fullPath: '/podcasts' }] }] }
    }
    if (path === '/api/libraries/a/items') return { results: this.shelf }
    if (path === '/api/libraries/a/scan' && method === 'POST') return 'OK'
    throw new Error(`${method} ${path}`)
  }
  kav = ({ path, query }: Call): unknown => {
    if (path === '/api/Account/login') return { apiKey: 'x' }
    if (path === '/api/Search/search') return { series: this.kavita.filter((t) => t.includes(query.get('queryString')!)).map((name) => ({ name })) }
    if (path === '/api/Library/libraries') return [{ id: 1, name: 'Books', type: 2, folders: ['/data/media/books'] }]
    if (path === '/api/Library/scan') return this.kavitaScans++, null
    if (path === '/api/Server/server-info-slim') return { kavitaVersion: '1' }
    throw new Error(path)
  }
  qbit = ({ method, path }: Call): unknown => {
    if (path.endsWith('/auth/login')) return 'Ok.'
    if (method === 'POST') this.qbitPosts.push(path)
    if (path.endsWith('/torrents/info')) return this.torrents
    if (path.endsWith('/transfer/info')) return { connection_status: 'connected' }
    return '5'
  }
  download(progress: number) {
    this.torrents = [{ hash: HASH.toLowerCase(), state: progress < 1 ? 'downloading' : 'stalledUP', category: 'books', progress, downloaded: progress * 1000, size: 1000, dlspeed: 5, num_seeds: 3, num_leechs: 0, has_metadata: true }]
  }
}
let world = new World()
process.env.LAZYLIBRARIAN_URL = await serve((c) => world.ll(c))
process.env.ABS_URL = await serve((c) => world.abs(c))
process.env.KAVITA_URL = await serve((c) => world.kav(c))
process.env.QBIT_URL = await serve((c) => world.qbit(c))
process.env.RADARR_URL = process.env.SONARR_URL = await serve(() => ({}))
process.env.OPENLIBRARY_URL = await serve(({ path, query }) => {
  if (path === '/authors/OL7A.json') return { name: 'Jane Austen' }
  if (path === '/search/authors.json') return { docs: [{ key: 'OL7A', name: 'Jane Austen', work_count: 3 }] }
  const one = /key:"([^"]+)"/.exec(query.get('q')!)?.[1]
  return { docs: one ? WORKS.filter((w) => w.key === one) : WORKS }
})
// like the site: the epub only comes with the session of its book page
process.env.FADEDPAGE_URL = await serve(({ path, query, headers }) =>
  path === '/csearc2.php' ? { rows: world.faded }
  : path === '/showbook.php' ? '<html>book</html>'
  : path === '/link.php' && query.get('file') === '20190424.epub' && String(headers.cookie).includes('SID=abc') ? 'PK epub' : 'Not found')
process.env.GUTENBERG_URL = await serve(({ path }) =>
  path === '/cache/epub/feeds/pg_catalog.csv.gz' ? gzipSync(world.gutenberg) : path === '/cache/epub/158/pg158-images-3.epub' ? 'PK gutenberg' : 'Not found')
process.env.HARDCOVER_URL = await serve(({ data, headers }) => {
  assert.equal(headers.authorization, 'Bearer t')
  if (data.query.includes('search(')) return { data: { search: { ids: ['12'] } } }
  if (data.variables.ids) return { data: { series: [{ id: 12, name: 'Austen', books_count: 3, author: { name: 'Jane Austen' } }] } }
  return { data: { series: [{ name: 'Austen', author: { name: 'Jane Austen' }, book_series: [
    { position: 1, book: { title: 'The Austen Collection', release_date: null } }, { position: 1, book: { title: 'Emma', release_date: '1815-01-01' } }, { position: 1.5, book: { title: 'Persuasion', release_date: null } },
    { position: 2, book: { title: 'Lost Pages', release_date: null } }, { position: 3, book: { title: 'Sanditon', release_date: '2999-02-01' } }] }] } }
})

beforeEach(() => {
  world = new World()
  forgetCatalog()
  db().exec('DELETE FROM problems; DELETE FROM requests')
})
const round = async (ms = 30_000) => { mock.timers.tick(ms); checkSoon(); await tick() }
const open = () => listProblems().map((p) => p.kind)
const emma = (mediaType: 'audiobook' | 'ebook') => createRequest(mum, { mediaType, scope: 'title', id: 1 })
const wrote = () => world.commands.filter((c) => !c.startsWith('forceProcess'))

test('an ebook goes from the Request to Kavita', async () => {
  const { id, author } = await emma('ebook')
  assert.equal(author, 'Jane Austen')
  world.finds = [{}]
  await bookSearches()
  assert.deepEqual(world.commands, ['addBook OL1W', 'queueBook OL1W eBook', 'searchBook OL1W eBook'])
  world.download(0.4)
  await round()
  assert.deepEqual([getRequest(id)!.status, getRequest(id)!.percent], ['downloading', 40])
  world.download(1)
  await round()
  world.books[0].Status = 'Open'
  world.history[0].Status = 'Seeding'
  await round()
  assert.equal(getRequest(id)!.stuckReason, 'Imported, waiting for Kavita to show it')
  assert.equal(world.kavitaScans, 1)
  world.kavita = ['Emma']
  await round()
  assert.equal(getRequest(id)!.status, 'available')
  const log = requestLog(id, admin)
  assert.deepEqual(log.map((s) => s.kind).sort(), ['available', 'download', 'grab', 'import', 'library', 'requested', 'search'])
  assert.ok(log.every((s) => s.endedAt))
  assert.ok(!JSON.stringify(log).includes('SECRET'))
  assert.ok(!JSON.stringify(requestLog(id, mum)).includes('GROUP'), 'a Requester sees no release names')
  assert.deepEqual(world.qbitPosts.filter((p) => /delete|setCategory|pause|stop/.test(p)), [])
})

test('an ebook LazyLibrarian finds nothing for comes from FadedPage, and its file is cleared once filed', async () => {
  const { id } = await emma('ebook')
  world.faded = [
    { pid: '1', title: 'Emma', lang: 'en', authors: [{ type: 'author', realname: 'Someone, Else' }] },
    { pid: '20190424', title: 'Emma (Austen #4)', lang: 'en', authors: [{ type: 'illustrator', realname: 'Brock, C. E.' }, { type: 'author', realname: 'Austen, Jane' }] },
  ]
  await bookSearches()
  const [d] = downloadsOf(id)
  assert.deepEqual([d!.indexer, d!.guid, d!.title, d!.state], ['FadedPage', 'fadedpage:20190424', 'Emma.epub', 'active'])
  assert.ok(existsSync(join(d!.path!, 'Emma.epub')))
  await round()
  assert.deepEqual(world.imported, [d!.path])
  world.books[0].Status = 'Open'
  await round()
  assert.equal(downloadsOf(id)[0]!.state, 'imported')
  assert.ok(!existsSync(join(d!.path!, 'Emma.epub')))
})

test('an ebook FadedPage lacks comes from Project Gutenberg', async () => {
  const { id } = await emma('ebook')
  world.gutenberg += '158,Text,1994-08-01,"Emma",en,"Austen, Jane, 1775-1817"\n'
  await bookSearches()
  const [d] = downloadsOf(id)
  assert.deepEqual([d!.indexer, d!.guid, d!.title, d!.state], ['Project Gutenberg', 'gutenberg:158', 'Emma.epub', 'active'])
  assert.ok(existsSync(join(d!.path!, 'Emma.epub')))
})

test('FadedPage being down is a search that found nothing', async () => {
  const { id } = await emma('ebook')
  world.faded = [{ pid: '666', title: 'Emma', lang: 'en', authors: [{ type: 'author', realname: 'Austen, Jane' }] }]
  await bookSearches()
  assert.deepEqual(downloadsOf(id), [])
  assert.equal(getRequest(id)!.stuckReason?.startsWith('Nothing acceptable found'), true)
})

test('an audiobook: only the AudioBooks library of Audiobookshelf is scanned', async () => {
  const { id } = await emma('audiobook')
  world.finds = [{}]
  await bookSearches()
  world.books[0].AudioStatus = 'Open'
  await round()
  world.shelf = [{ relPath: 'Jane Austen/Emma', media: { metadata: { title: 'Track 01' } } }]
  await round()
  assert.equal(getRequest(id)!.status, 'available')
  assert.deepEqual([...new Set(world.absCalls)].sort(), ['GET /api/libraries', 'GET /api/libraries/a/items', 'POST /api/libraries/a/scan'])
})

test('a book the library has is Available at once and never handed to LazyLibrarian', async () => {
  world.shelf = [{ media: { metadata: { title: 'Emma', subtitle: 'A Novel', authorName: 'Jane Austen' } } }]
  assert.equal((await emma('audiobook')).status, 'available')
  world.kavita = ['Emma']
  assert.equal((await emma('ebook')).status, 'available')
  // filed by LazyLibrarian earlier, and not yet in Kavita
  world.kavita = []
  world.books = [{ BookID: 'OL2W', BookName: 'Persuasion', AuthorName: 'Jane Austen', Status: 'Open', AudioStatus: 'Skipped' }]
  const { id } = await createRequest(mum, { mediaType: 'ebook', scope: 'title', id: 2 })
  await bookSearches()
  assert.equal(getRequest(id)!.status, 'available')
  assert.deepEqual(world.commands, [])
})

test('nothing is handed over while the library cannot be read', async () => {
  delete process.env.ABS_API_KEY
  const { id } = await emma('audiobook')
  await bookSearches()
  assert.deepEqual(world.commands, [])
  assert.match((await stuck()).notices.join(), /ABS_API_KEY/)
  process.env.ABS_API_KEY = 'k'
  mock.timers.tick(2 * MINUTE)
  await bookSearches()
  assert.equal(world.commands.length, 3)
  assert.equal(getRequest(id)!.status, 'requested')
})

test('everything by an author is one Request; its books have their own states', async () => {
  world.kavita = ['Persuasion']
  const { id, title, books } = await createRequest(mum, { mediaType: 'ebook', scope: 'author', id: 7 })
  assert.equal(title, 'Everything by Jane Austen')
  assert.deepEqual(books, { available: 1, total: 3 })
  await bookSearches()
  assert.deepEqual(wrote(), ['addBook OL1W', 'queueBook OL1W eBook', 'searchBook OL1W eBook'], 'neither the owned book nor the unreleased one')
  assert.deepEqual(bookStates(id).map((b) => [b.title, b.state]), [
    ['Emma', 'Not found yet, searched again later'], ['Persuasion', 'Available'], ['Sanditon', 'Not released yet, expected 2999-01-01']])
  assert.match(getRequest(id)!.stuckReason!, /^1 of 3 books are Available\. Nothing acceptable found/)
  world.kavita.push('Emma')
  mock.timers.tick(20 * MINUTE)
  await bookSearches()
  assert.equal(getRequest(id)!.status, 'available', 'an unreleased book does not hold it back')
})

test('audiobooks: everything by an author is for the Admin alone; ebooks for anyone', async () => {
  await assert.rejects(createRequest(mum, { mediaType: 'audiobook', scope: 'author', id: 7 }))
  assert.equal(db().prepare('SELECT count(*) n FROM requests').get()!.n, 0)
  assert.equal((await createRequest(admin, { mediaType: 'audiobook', scope: 'author', id: 7 })).books!.total, 3)
  for (const account of [mum, admin]) assert.equal((await createRequest(account, { mediaType: 'ebook', scope: 'author', id: 7 })).books!.total, 3)
})

test('a series comes from Hardcover, and more of its books can be added later', async () => {
  assert.deepEqual((await findGroups('austen')).series, [{ id: 12, name: 'Austen', author: 'Jane Austen', books: 3 }])
  assert.deepEqual((await seriesBooks(12))!.books.map((b) => b.title), ['Emma', 'Persuasion', 'Lost Pages', 'Sanditon'], 'the box set is not book 1')
  const { id, books } = await createRequest(mum, { mediaType: 'ebook', scope: 'series', id: 12 })
  assert.equal(books!.total, 2, 'without the story in between and the book OpenLibrary lacks')
  await assert.rejects(createRequest(mum, { mediaType: 'ebook', scope: 'series', id: 12, books: [99] }), /not on the list/)
  await assert.rejects(createRequest(mum, { mediaType: 'ebook', scope: 'series', id: 12, books: [] }), /at least one/)
  const again = await createRequest(mum, { mediaType: 'ebook', scope: 'series', id: 12, books: [1, 2] })
  assert.deepEqual([again.id, again.books!.total], [id, 3])
})

test('box sets are told from books by their titles', () => {
  for (const t of ['The Magic Faraway Tree Collection', 'Faraway Tree Stories: Three Books in One', 'Farawaytree X3 S', 'The Complete Series', 'Narnia Boxed Set']) assert.ok(BOX_SET.test(t), t)
  for (const t of ['The Enchanted Wood', 'Adventure of the Goblin Dog', "The Magic Faraway Tree: Moonface's Story", 'The Collector', 'Emma']) assert.ok(!BOX_SET.test(t), t)
})

test('nothing found: the waits grow, then a Problem opens, and a find closes it', async () => {
  const { id } = await emma('ebook')
  for (const wait of [0, 15, 60, 360, 1440]) {
    assert.deepEqual(open(), [])
    mock.timers.tick(wait * MINUTE)
    await bookSearches()
  }
  assert.deepEqual(open(), ['nothing-found'])
  assert.equal(world.commands.filter((c) => c.startsWith('searchBook')).length, 5)
  await searchAgain(admin, id)
  world.finds = [{}]
  await bookSearches()
  world.download(0.1)
  await round()
  await round()
  assert.deepEqual(open(), [])
})

test('LazyLibrarian fails a download: another is searched, and a Problem opens when none is left', async () => {
  const { id } = await emma('ebook')
  world.finds = [{}]
  await bookSearches()
  Object.assign(world.history[0], { Status: 'Failed', DLResult: 'No progress for 2 hours: http://idx/get?id=1&apikey=SECRET&x=1' })
  world.books[0].Status = 'Wanted'
  await round()
  assert.deepEqual(downloadsOf(id).map((d) => [d.state, d.reason]), [['dead', 'No progress for 2 hours: http://idx/get?id=1&apikey=***&x=1']], 'without the key')
  await bookSearches()
  assert.deepEqual(open(), ['out-of-releases'])
  assert.deepEqual(world.qbitPosts.filter((p) => p.includes('delete')), [])
})

test('a release named after another book of the Request, filed as this one, is a Problem until the file is replaced', async () => {
  const { id } = await createRequest(mum, { mediaType: 'ebook', scope: 'author', id: 7 })
  world.finds = [{ NZBtitle: 'Jane Austen Emma #2Persuasion.epub' }]
  await bookSearches()
  const file = join(dir, 'Emma.epub')
  writeFileSync(file, 'PK persuasion')
  world.books[0].Status = 'Open'
  Object.assign(world.history[0], { Status: 'Processed', DLResult: file })
  world.kavita = ['Emma']
  await round()
  await round()
  assert.deepEqual(open(), ['wrong-book'])
  assert.equal(listProblems()[0]!.summary, 'Persuasion was filed as Emma')
  assert.notEqual(bookStates(id)[0]!.state, 'Available', 'though Kavita shows a file of its name')
  assert.deepEqual(downloadsOf(id).map((d) => d.state), ['dead'])
  writeFileSync(file, 'PK the real emma')
  await round()
  await round()
  assert.deepEqual([open(), bookStates(id)[0]!.state], [[], 'Available'])
})

test('a dead book torrent is never removed by Arrmy; what LazyLibrarian leaves becomes a Problem', async () => {
  await emma('ebook')
  world.finds = [{}]
  await bookSearches()
  world.download(0.1)
  for (let i = 0; i < 185; i++) { mock.timers.tick(MINUTE); await tick() }
  assert.deepEqual(open(), ['download-stuck'])
  assert.deepEqual(world.qbitPosts.filter((p) => p.includes('delete')), [])
})

test('a finished download that is not filed is processed again, then a Problem', async () => {
  await emma('ebook')
  world.finds = [{}]
  await bookSearches()
  world.download(1)
  for (let i = 0; i < 6; i++) await round(10 * MINUTE)
  assert.equal(world.commands.filter((c) => c === 'forceProcess').length, 3)
  assert.deepEqual(open(), ['import-failed'])
})

test('Remove forgets the Request, marks the book Skipped and touches no file or torrent', async () => {
  const { id } = await emma('audiobook')
  world.finds = [{}]
  await bookSearches()
  await assert.rejects(removeRequest(mum, id), /Only the Admin/)
  await assert.rejects(tryAnotherRelease(admin, id), /LazyLibrarian picks/)
  await assert.rejects(releasesFor(id), /LazyLibrarian picks/)
  world.commands = []
  await removeRequest(admin, id)
  assert.deepEqual(world.commands, ['unqueueBook OL1W AudioBook'])
  assert.equal(getRequest(id), null)
  assert.deepEqual(world.qbitPosts.filter((p) => !p.endsWith('/auth/login')), [])
})
