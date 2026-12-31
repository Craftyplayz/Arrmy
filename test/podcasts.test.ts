import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, mock, test } from 'node:test'
import { requestInput, safeRequest, tracker } from '../src/app/requests/view.ts'
import type { Account } from '../src/lib/accounts.ts'
import { db } from '../src/lib/db.ts'
import { listProblems } from '../src/lib/problems.ts'
import { disk } from '../src/lib/requests/podcasts.ts'
import { folderName, publicFeed, sameAs } from '../src/lib/requests/podcastrules.ts'
import { createRequest, getRequest, removeRequest, requestLog, search, stuck, titleFor, tryAnotherRelease } from '../src/lib/requests/index.ts'
import { checkSoon, tick } from '../src/lib/requests/loop.ts'

const admin: Account = { id: 1, username: 'boss', role: 'admin' }, mum: Account = { id: 2, username: 'mum', role: 'requester' }
const MINUTE = 60_000
const dir = mkdtempSync(join(tmpdir(), 'arrmy-podcasts-'))
Object.assign(process.env, { ARRMY_DB: join(dir, 'arrmy.db'), SESSION_SECRET: 's', ABS_API_KEY: 'k', QBIT_PASSWORD: 'q' })
mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-31T12:00:00Z') })

const found = (id: number, title: string) => ({ id, artistId: 9, title, artistName: 'Ann', cover: 'http://c/x.jpg', feedUrl: feeds[id] ?? `http://feed.example.com/${id}`, genres: ['History', 'Podcasts'], explicit: false })
let taken: string[], feeds: Record<number, string>
disk.has = (folder) => taken.includes(folder)
let shelf: any[], writes: { path: string; data: any }[], down: number
beforeEach(() => {
  shelf = [], writes = [], down = 0, taken = [], feeds = {}
  db().exec('DELETE FROM requests; DELETE FROM problems')
})
const server = createServer((req, res) => {
  let body = ''
  req.on('data', (d) => (body += d)).on('end', () => {
    const { pathname } = new URL(req.url!, 'http://x'), data = body ? JSON.parse(body) : null
    if (down && req.method === 'POST') return void res.writeHead(down).end()
    if (req.method === 'POST') writes.push({ path: pathname, data })
    const answer = pathname === '/api/libraries' ? { libraries: [
      { id: 'a', mediaType: 'book', folders: [{ id: 'fa', fullPath: '/audiobooks' }] }, { id: 'p', mediaType: 'podcast', folders: [{ id: 'fp', fullPath: '/podcasts' }] }] }
      : pathname === '/api/libraries/p/items' ? { results: shelf }
      : pathname === '/api/search/podcast' ? [found(1, '.Rome: A/B'), found(2, 'Had Already'), { id: 3, title: 'No feed' }]
      : pathname === '/api/podcasts/feed' ? { podcast: { metadata: { description: 'd', language: 'en' }, episodes: [1, 4, 2, 3].map((n) => ({ title: `e${n}`, publishedAt: n, enclosure: { url: `http://e/${n}` } })) } }
      : pathname === '/api/podcasts' ? { id: 'new' }
      : pathname === '/api/podcasts/new/download-episodes' ? 'OK' : null
    if (answer === null) return void res.writeHead(404).end()
    res.end(JSON.stringify(answer))
  })
})
await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
process.env.ABS_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
after(() => {
  server.close()
  db().close()
  rmSync(dir, { recursive: true })
})

const item = (title: string, more: Record<string, unknown> = {}, numEpisodes = 0, relPath = title) => ({ relPath, media: { numEpisodes, metadata: { title, ...more } } })
const ask = () => createRequest(mum, { mediaType: 'podcast', id: 1, term: 'rome' })
const round = async () => { checkSoon(); await tick() }
const kinds = () => listProblems().map((p) => p.kind)

test('matching and folder names', () => {
  const wanted = { feedUrl: 'f', itunesId: 5, title: 'The Café Show!' }
  const had = [{ title: 'the cafe show', feedUrl: null, itunesId: null }, { title: 'x', feedUrl: null, itunesId: '5' }, { title: 'y', feedUrl: 'f', itunesId: null }]
  assert.equal(sameAs(wanted, had)!.podcast, had[2])
  assert.equal(sameAs(wanted, had.slice(0, 2))!.podcast, had[1])
  assert.deepEqual(sameAs(wanted, had.slice(0, 1)), { podcast: had[0], byName: true })
  assert.equal(sameAs({ ...wanted, title: '!!' }, [{ title: '??', feedUrl: null, itunesId: null }]), undefined)
  assert.equal(folderName(' ..A/B\\C:  d. '), 'A B C d')
  assert.equal(folderName('x'.repeat(200)).length, 120)
  assert.equal(folderName('../..'), '')
})

test('long titles fit in bytes, and only a public feed is allowed', () => {
  assert.equal(folderName('\u6f22'.repeat(120)), '\u6f22'.repeat(66))
  assert.equal(folderName('a' + '\u{1f3a7}'.repeat(60)), 'a' + '\u{1f3a7}'.repeat(49))
  for (const ok of ['http://feeds.example.com/x', 'https://example.org:8080/rss']) assert.ok(publicFeed(ok), ok)
  for (const bad of [
    'file:///etc/passwd', 'ftp://example.com/x', 'not a url', 'http://127.0.0.1/', 'http://0x7f.1/', 'http://2130706433/', 'http://8.8.8.8/', 'http://[::1]/', 'http://[fd00::1]/',
    'http://localhost/', 'http://radarr:7878/', 'http://nas./', 'http://box.local/', 'http://a.internal./', 'http://x.localhost/', 'http://router.LAN/',
  ]) assert.ok(!publicFeed(bad), bad)
})

test('a taken folder, on disk or in the library, is never reused', async () => {
  taken = ['Rome A B']
  await ask()
  await round()
  assert.equal(writes[1]!.data.path, '/podcasts/Rome A B [1]')

  db().exec('DELETE FROM requests')
  writes = [], taken = ['Rome A B [1]'], shelf = [item('Other', {}, 0, 'rome a b')]
  const { id } = await ask()
  await round()
  assert.equal(writes.length, 0)
  assert.deepEqual(kinds(), ['podcast-not-added'])
  assert.match(JSON.stringify(listProblems()[0]!.detail), /folders Arrmy would use for this podcast are taken/)
  assert.equal(getRequest(id)!.status, 'requested')
})

test('a feed that is not on a public host is not handed to Audiobookshelf', async () => {
  feeds = { 1: 'http://192.168.16.3/feed' }
  await ask()
  await round()
  assert.equal(writes.length, 0)
  assert.deepEqual(kinds(), ['podcast-not-added'])
  assert.match(JSON.stringify(listProblems()[0]!.detail), /not a public web address/)
})

test('search marks what Audiobookshelf has; a feed is never taken from the browser', async () => {
  shelf = [item('Had Already')]
  const results = await search('rome', 'podcast')
  assert.deepEqual(results.map((r) => [r.title, r.owned]), [['.Rome: A/B', false], ['Had Already', true]])
  assert.deepEqual(results[0]!.genres, ['History'])
  assert.equal((await titleFor('podcast', 2, 'rome'))!.owned, true)
  await assert.rejects(createRequest(mum, { mediaType: 'podcast', id: 2, term: 'rome' }), /already has/)
  await assert.rejects(createRequest(mum, { mediaType: 'podcast', id: 99, term: 'rome' }), /not in the search results/)
  const form = new FormData()
  for (const [k, v] of [['mediaType', 'podcast'], ['id', '1'], ['term', 'rome'], ['feedUrl', 'http://evil']]) form.set(k!, v!)
  assert.deepEqual(requestInput(form), { mediaType: 'podcast', id: 1, term: 'rome' })
  assert.equal(writes.length, 0)
})

test('subscribes, downloads the newest 3 and becomes Available; Remove only forgets', async () => {
  const { id } = await ask()
  assert.equal((await ask()).id, id)
  await round()
  assert.deepEqual(writes.map((w) => w.path), ['/api/podcasts/feed', '/api/podcasts', '/api/podcasts/new/download-episodes'])
  assert.deepEqual(writes[0]!.data, { rssFeed: 'http://feed.example.com/1' })
  const { media, ...where } = writes[1]!.data
  assert.deepEqual(where, { libraryId: 'p', folderId: 'fp', path: '/podcasts/Rome A B' })
  assert.deepEqual([media.autoDownloadEpisodes, media.autoDownloadSchedule, media.metadata.feedUrl, media.metadata.itunesId], [true, '0 3 * * *', 'http://feed.example.com/1', '1'])
  assert.deepEqual(writes[2]!.data.map((e: any) => e.title), ['e4', 'e3', 'e2'])
  let request = getRequest(id)!
  assert.deepEqual([request.status, request.waiting, request.stuckReason, request.author], ['requested', 'Waiting for the first episodes.', null, 'Ann'])
  assert.equal(safeRequest(request).waiting, request.waiting)

  shelf = [item('Renamed', { feedUrl: 'http://feed.example.com/1' }, 3)]
  await round()
  request = getRequest(id)!
  assert.deepEqual([request.status, request.waiting], ['available', null])
  const steps = requestLog(id, mum)
  assert.deepEqual(steps.map((s) => s.label), ['Requested by mum', 'Subscribed in Audiobookshelf', 'First episodes downloaded', 'Ready to listen'])
  assert.deepEqual(tracker(request, steps).map((s) => [s.name, s.state]), [['Requested', 'done'], ['Subscribed', 'done'], ['Downloading', 'done'], ['Available', 'done']])
  assert.equal(writes.length, 3)

  await assert.rejects(tryAnotherRelease(admin, id), /no releases/)
  await removeRequest(admin, id)
  assert.equal(getRequest(id), null)
  assert.equal(writes.length, 3)
})

test('no episode within 30 minutes opens a Problem, closed when one arrives', async () => {
  const { id } = await ask()
  await round()
  shelf = [item('.Rome: A/B', { feedUrl: 'http://feed.example.com/1' })]
  mock.timers.tick(29 * MINUTE)
  await round()
  assert.deepEqual(kinds(), [])
  mock.timers.tick(2 * MINUTE)
  await round()
  assert.deepEqual(kinds(), ['podcast-no-episodes'])
  assert.equal(getRequest(id)!.stuckReason, 'The Doctarr is working on it')
  assert.equal((await stuck()).requests.length, 1)
  shelf = [item('.Rome: A/B', { feedUrl: 'http://feed.example.com/1' }, 1)]
  await round()
  assert.deepEqual(kinds(), [])
})

test('a create that fails is a Problem and is tried again; an app that is down is waited for first', async () => {
  down = 500
  const { id } = await ask()
  await round()
  assert.deepEqual(kinds(), ['podcast-not-added'])
  down = 0
  await round()
  assert.equal(writes.length, 0) // backing off
  mock.timers.tick(MINUTE)
  await round()
  assert.equal(writes.length, 3)
  assert.deepEqual(kinds(), [])

  await removeRequest(admin, id)
  down = 503
  await ask()
  await round()
  assert.deepEqual(kinds(), [])
  mock.timers.tick(31 * MINUTE)
  await round()
  assert.deepEqual(kinds(), ['podcast-not-added'])
})
