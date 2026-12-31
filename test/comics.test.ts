import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, beforeEach, mock, test } from 'node:test'
import { requestInput, safeRequest, titleLine, tracker } from '../src/app/requests/view.ts'
import type { Account } from '../src/lib/accounts.ts'
import { db, migrate } from '../src/lib/db.ts'
import { listProblems } from '../src/lib/problems.ts'
import { readResults, readVolume } from '../src/lib/requests/comicrules.ts'
import { reconcileComics } from '../src/lib/requests/comics.ts'
import { createRequest, getRequest, removeRequest, requestLog, search, searchAgain, stuck, suggest, titleFor, tryAnotherRelease } from '../src/lib/requests/index.ts'
import { NOTHING_WAIT } from '../src/lib/requests/mangarules.ts'

const admin: Account = { id: 1, username: 'boss', role: 'admin' }, mum: Account = { id: 2, username: 'mum', role: 'requester' }
const MINUTE = 60_000, ID = 18166
const dir = mkdtempSync(join(tmpdir(), 'arrmy-comics-'))
Object.assign(process.env, { ARRMY_DB: join(dir, 'arrmy.db'), SESSION_SECRET: 's', KAPOWARR_API_KEY: 'k', QBIT_PASSWORD: 'q' })
mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-31T12:00:00Z') })

const result = { comicvine_id: ID, title: 'Invincible', year: 2003, publisher: 'Image', issue_count: 3, cover_link: 'https://comicvine.gamespot.com/a/uploads/scale_small/i.jpg',
  description: '<p>A <b>hero</b> &amp; son.</p><p>More</p>', already_added: null }
/** Dates of the issues, and how many of the first ones have a file. */
let dates: (string | null)[], filed: number, added: boolean, monitored: boolean, queue: any[], writes: { method: string; path: string; data: any }[], down: number, conflict: boolean, busy: boolean, nonsense: boolean
/** slow: an add is never answered. limit: ComicVine has had enough. */
let slow: boolean, limit: boolean, gets: string[]
beforeEach(() => {
  dates = ['2003-01-01', '2003-02-01', '2027-03-01'], filed = 0, added = false, monitored = true, queue = [], writes = [], down = 0, conflict = false, busy = false, nonsense = false, slow = false, limit = false, gets = []
  db().exec('DELETE FROM requests; DELETE FROM problems')
})
const volume = () => ({ id: 7, comicvine_id: ID, monitored, issues: dates.map((date, i) => ({ date, files: i < filed ? [{ id: i }] : [] })) })
const server = createServer((req, res) => {
  let body = ''
  req.on('data', (d) => (body += d)).on('end', () => {
    const url = new URL(req.url!, 'http://x'), path = url.pathname.replace('/api', ''), method = req.method!
    if (down) return void res.writeHead(down).end()
    assert.equal(url.searchParams.get('api_key'), 'k')
    const say = (result: unknown, status = 200, error: string | null = null) => void res.writeHead(status).end(JSON.stringify({ error, result }))
    if (method !== 'GET') writes.push({ method, path, data: body ? JSON.parse(body) : null })
    else gets.push(path)
    if (limit && path === '/volumes/7') return say({}, 509, 'MetadataSourceRateLimitReached')
    if (slow && method === 'POST' && path === '/volumes') return
    if (method === 'POST' && path === '/volumes') {
      added = true
      return conflict ? say({}, 400, 'VolumeAlreadyAdded') : say(volume(), 201)
    }
    if (method === 'DELETE' && path === '/volumes/7') return busy ? say({}, 400, 'VolumeDownloadedFor') : ((added = false), say({}))
    if (path === '/volumes/search') return say([{ ...result, already_added: added ? 7 : null }, { comicvine_id: '../1', title: 'bad' }])
    if (path === '/volumes') return say(nonsense ? { oops: true } : added ? [{ id: 7, comicvine_id: ID, monitored, issue_count: dates.length, issues_downloaded: filed }] : [])
    if (path === '/volumes/7' && method === 'GET') return say(volume())
    if (path === '/rootfolder') return say([{ id: 4, folder: '/data/media/comics/comics/' }])
    if (path === '/activity/queue') return say(queue)
    say({})
  })
})
await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
process.env.KAPOWARR_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
after(() => {
  server.close()
  db().close()
  rmSync(dir, { recursive: true })
})

const ask = () => createRequest(mum, { mediaType: 'comic', id: ID })
const kinds = () => listProblems().map((p) => p.kind)
const paths = () => writes.map((w) => `${w.method} ${w.path}`)
const entry = (status: string, progress = 0, id = 1) => ({ id, volume_id: 7, status, progress })

test('the search is read carefully, and nothing of a title comes from the browser', async () => {
  const results = await search('invincible', 'comic')
  assert.deepEqual(results.map((r) => [r.title, r.workId, r.author, r.about, r.overview, r.owned]), [['Invincible', ID, 'Image', '3 issues', 'A hero & son. More', false]])
  assert.equal((await titleFor('comic', ID))!.title, 'Invincible')
  assert.deepEqual(await suggest('invincible', 'comic'), [])
  const form = new FormData()
  for (const [k, v] of [['mediaType', 'comic'], ['id', String(ID)], ['title', 'evil']]) form.set(k!, v!)
  assert.deepEqual(requestInput(form), { mediaType: 'comic', id: ID })
  for (const bad of ['1234567890', '1;2', '-1', '']) {
    form.set('id', bad)
    assert.equal(requestInput(form), null, bad)
  }
  await assert.rejects(createRequest(mum, { mediaType: 'comic', id: 1e9 }), /not known/)
  await assert.rejects(createRequest(mum, { mediaType: 'comic', id: 5 }), /not known/)
  added = true, filed = 3
  assert.equal((await search('invincible', 'comic'))[0]!.owned, true)
  await assert.rejects(ask(), /in the library already/)
  assert.equal(writes.length, 0)
})

test('which issues count, and only ComicVine covers', () => {
  const count = (issues: [string | null, number][]) => readVolume({ id: 1, issues: issues.map(([date, n]) => ({ date, files: Array(n).fill({}) })) }, '2026-12-31')
  assert.deepEqual([count([['2026-12-31', 1], ['2027-01-01', 0], [null, 0]]).total, count([['2027-01-01', 1]]).have, count([[null, 0], [null, 1]]).total], [1, 1, 2])
  const [kept, other, plain] = readResults(['https://comicvine.gamespot.com/a.jpg', 'https://evil.example/a.jpg', 'http://comicvine.gamespot.com/a.jpg']
    .map((cover_link) => ({ ...result, cover_link })))
  assert.deepEqual([kept!.cover, other!.cover, plain!.cover], ['https://comicvine.gamespot.com/a.jpg', null, null])
})

test('adds the volume, is Available once every released issue is filed, and stays there; Remove keeps the files', async () => {
  const { id } = await ask()
  assert.equal((await ask()).id, id)
  await reconcileComics()
  assert.deepEqual(writes, [{ method: 'POST', path: '/volumes', data: { comicvine_id: ID, root_folder_id: 4, monitor: true, monitoring_scheme: 'all', monitor_new_issues: true, special_version: 'auto', auto_search: true } }])
  assert.equal(getRequest(id)!.status, 'requested')

  filed = 1, queue = [entry('downloading', 50)]
  await reconcileComics()
  let request = getRequest(id)!
  assert.deepEqual([request.status, request.percent, request.chapters], ['downloading', 50, { available: 1, total: 2 }])
  assert.equal(safeRequest(request).chapters, request.chapters)
  assert.match(titleLine(request), /Image, 1 of 2 issues/)

  filed = 2, queue = []
  await reconcileComics()
  request = getRequest(id)!
  assert.equal(request.status, 'available')
  const steps = requestLog(id, mum)
  assert.deepEqual(steps.map((s) => s.label), ['Requested by mum', 'Looking for issues', 'Downloading issues', 'Ready to read'])
  assert.ok(tracker(request, steps).every((s) => s.state === 'done'))

  dates.push('2004-01-01')
  await reconcileComics()
  assert.deepEqual([getRequest(id)!.status, getRequest(id)!.chapters], ['available', { available: 2, total: 3 }])

  await assert.rejects(tryAnotherRelease(admin, id), /picks the releases/)
  await assert.rejects(removeRequest(mum, id), /Only the Admin/)
  writes = []
  await searchAgain(admin, id)
  assert.deepEqual(writes, [{ method: 'POST', path: '/system/tasks', data: { cmd: 'auto_search', volume_id: 7 } }])
  writes = [], busy = true, queue = [entry('downloading', 0, 11), { ...entry('queued', 0, 13), volume_id: 99 }]
  await assert.rejects(removeRequest(admin, id), /still busy/)
  assert.ok(getRequest(id))
  writes = [], busy = false
  await removeRequest(admin, id)
  assert.deepEqual(paths(), ['PUT /volumes/7', 'DELETE /activity/queue/11', 'DELETE /volumes/7'])
  assert.equal(getRequest(id), null)
})

test('a volume Kapowarr has already is adopted, and Remove leaves it alone', async () => {
  conflict = true
  const { id } = await ask()
  await reconcileComics()
  assert.deepEqual(paths(), ['POST /volumes', 'PUT /volumes/7', 'POST /system/tasks'])
  assert.deepEqual(writes[1]!.data, { monitoring_scheme: 'all' })
  writes = []
  await removeRequest(admin, id)
  assert.equal(writes.length, 0)

  monitored = false // the Admin's choice stays, and nothing is searched
  const again = await ask()
  await reconcileComics()
  mock.timers.tick(16 * MINUTE)
  await reconcileComics()
  await removeRequest(admin, again.id)
  assert.equal(writes.length, 0)
})

test('missing issues are searched again with backoff; nothing found becomes a Problem that progress closes', async () => {
  const { id } = await ask()
  await reconcileComics()
  writes = []
  await reconcileComics()
  assert.equal(writes.length, 0)
  mock.timers.tick(15 * MINUTE)
  await reconcileComics()
  mock.timers.tick(15 * MINUTE)
  await reconcileComics()
  assert.deepEqual(paths(), ['POST /system/tasks'])
  mock.timers.tick(NOTHING_WAIT)
  await reconcileComics()
  assert.deepEqual(kinds(), ['nothing-found'])
  assert.equal(getRequest(id)!.stuckReason, 'The Doctarr is working on it')
  filed = 1
  await reconcileComics()
  assert.deepEqual(kinds(), [])
})

test('a volume with nothing released yet just waits', async () => {
  dates = ['2027-03-01']
  const { id } = await ask()
  await reconcileComics()
  writes = []
  mock.timers.tick(NOTHING_WAIT * 2)
  await reconcileComics()
  assert.deepEqual([writes.length, kinds(), getRequest(id)!.waiting], [0, [], 'Waiting for the first issue to come out.'])
})

test('an app that is down is waited for; one that answers nonsense becomes a Problem and recovers', async () => {
  const { id } = await ask()
  down = 503
  for (let i = 0; i < 8; i++) await reconcileComics()
  assert.deepEqual(kinds(), [])
  assert.deepEqual((await stuck()).notices.filter((n) => /Kapowarr/.test(n)), ['Kapowarr is not answering, so comics are waiting.'])
  down = 0, nonsense = true
  for (let i = 0; i < 5; i++) {
    await reconcileComics()
    mock.timers.tick(61 * MINUTE)
  }
  assert.deepEqual(kinds(), ['search-failing'])
  nonsense = false
  await reconcileComics()
  assert.deepEqual(kinds(), [])
  assert.equal(getRequest(id)!.status, 'requested')
})

/** An add that gets no answer within Arrmy's own time limit, which is made short here. */
async function timedOut() {
  slow = true
  const timeout = AbortSignal.timeout.bind(AbortSignal), short = mock.method(AbortSignal, 'timeout', (ms: number) => timeout(ms === 120_000 ? 50 : ms))
  await reconcileComics()
  short.mock.restore()
  slow = false
}

test('an add without an answer is waited for, not sent twice, and the volume is Arrmy\'s own', async () => {
  const { id } = await ask()
  await timedOut()
  await reconcileComics()
  assert.deepEqual(paths(), ['POST /volumes'])
  await assert.rejects(removeRequest(admin, id), /still adding/)
  added = true
  writes = []
  await reconcileComics()
  assert.equal(writes.length, 0)
  await removeRequest(admin, id)
  assert.deepEqual(paths(), ['PUT /volumes/7', 'DELETE /volumes/7'])

  // Removed before Arrmy ever saw it listed: found by ComicVine's id
  const again = await ask()
  await timedOut()
  added = true, writes = []
  await removeRequest(admin, again.id)
  assert.deepEqual(paths(), ['PUT /volumes/7', 'DELETE /volumes/7'])

  // never turned up: sent again after the wait
  await ask()
  await timedOut()
  writes = []
  mock.timers.tick(10 * MINUTE)
  await reconcileComics()
  assert.deepEqual(paths(), ['POST /volumes'])
})

test('All asks ComicVine nothing', async () => {
  const asked: string[] = [], fake = mock.method(globalThis, 'fetch', async (url: string) => {
    asked.push(String(url))
    throw new Error('offline')
  })
  mock.method(console, 'error', () => {})
  await search('invincible', 'all')
  fake.mock.restore()
  mock.restoreAll()
  assert.ok(asked.length > 0)
  assert.deepEqual(asked.filter((u) => u.includes('/volumes')), [])
})

test('the rate limit is waited out, and ends the round', async () => {
  const first = await ask()
  await reconcileComics()
  db().prepare("INSERT INTO requests (media_type, external_id, title, comic, added, app_id, requested_by, requested_at, asked_at) SELECT media_type, 2, title, comic, added, app_id, requested_by, requested_at, asked_at FROM requests WHERE id = ?").run(first.id)
  added = true, limit = true, gets = []
  for (let i = 0; i < 8; i++) await reconcileComics()
  assert.deepEqual(kinds(), [])
  assert.equal(gets.filter((p) => p === '/volumes/7').length, 8) // one Request a round, not both
  assert.equal(db().prepare('SELECT max(failed_searches) AS n FROM requests').get()!.n, 0)
})

test('errors on an Available Request are backed off, without a Problem', async () => {
  const { id } = await ask()
  await reconcileComics()
  filed = 2
  await reconcileComics()
  assert.equal(getRequest(id)!.status, 'available')
  filed = 1, nonsense = true, gets = []
  await reconcileComics()
  await reconcileComics()
  assert.equal(gets.length, 1)
  for (let i = 0; i < 6; i++) {
    mock.timers.tick(61 * MINUTE)
    await reconcileComics()
  }
  assert.deepEqual(kinds(), [])
})

test('Search again finds the volume by ComicVine\'s id', async () => {
  const { id } = await ask()
  await reconcileComics()
  added = false, writes = []
  await searchAgain(admin, id)
  assert.equal(writes.length, 0)
})

test('the rebuild of requests keeps what points at it', () => {
  const old = join(dir, 'migrations')
  for (const name of readdirSync('src/db/migrations').filter((f) => f < '016')) cpSync(join('src/db/migrations', name), join(old, name), { recursive: true })
  const database = new DatabaseSync(':memory:')
  migrate(database, old)
  database.exec(`INSERT INTO accounts (id, username, password_hash, role) VALUES (1, 'a', 'x', 'requester');
    INSERT INTO requests (media_type, external_id, title, requested_by, requested_at, asked_at, manga, follow) VALUES ('tv', 1, 't', 'a', 1, 1, 'm', 1);
    INSERT INTO device_files (id, account_id, kind, path, request_id) VALUES ('f', 1, 'manga', 'p', 1)`)
  migrate(database)
  assert.deepEqual({ ...database.prepare('SELECT r.follow, r.manga, f.request_id FROM requests r, device_files f').get() }, { follow: 1, manga: 'm', request_id: 1 })
  database.close()
})
