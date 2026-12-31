import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, mock, test } from 'node:test'
import { requestInput, safeRequest, titleLine, tracker } from '../src/app/requests/view.ts'
import type { Account } from '../src/lib/accounts.ts'
import { db } from '../src/lib/db.ts'
import { listProblems } from '../src/lib/problems.ts'
import { createRequest, getRequest, removeRequest, requestLog, search, searchAgain, stuck, titleFor, tryAnotherRelease } from '../src/lib/requests/index.ts'
import { reconcileManga } from '../src/lib/requests/manga.ts'
import { NOTHING_WAIT, plainErrors, readResults } from '../src/lib/requests/mangarules.ts'

const admin: Account = { id: 1, username: 'boss', role: 'admin' }, mum: Account = { id: 2, username: 'mum', role: 'requester' }
const MINUTE = 60_000, ID = 55099564912
const dir = mkdtempSync(join(tmpdir(), 'arrmy-manga-'))
Object.assign(process.env, { ARRMY_DB: join(dir, 'arrmy.db'), SESSION_SECRET: 's', MANGARR_API_KEY: 'k', QBIT_PASSWORD: 'q' })
mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-31T12:00:00Z') })

const result = { provider_id: String(ID), title: 'Berserk', preferred_title: '', english_title: 'Berserk', alt_titles: ['ベルセルク'], year: 1989, status: 'releasing',
  cover_url: 'https://cdn.mangaupdates.com/image/b.jpg', description: 'd', genres: ['Action'], total_chapters: 3, total_volumes: 1, in_library: false }
let series: any[], queue: any[], writes: { method: string; path: string; data: any }[], down: number, refreshing: boolean, conflict: boolean, nonsense: boolean, slow: boolean
beforeEach(() => {
  series = [], queue = [], writes = [], down = 0, refreshing = false, conflict = false, nonsense = false, slow = false
  db().exec('DELETE FROM requests; DELETE FROM problems')
})
const made = (have = 0, total = 0, monitored = true) => ({ monitored, id: 7, mangaupdates_id: ID, downloaded_count: have, chapter_count: total })
const server = createServer((req, res) => {
  let body = ''
  req.on('data', (d) => (body += d)).on('end', () => {
    const path = new URL(req.url!, 'http://x').pathname.replace('/api/v1', ''), method = req.method!
    if (down) return void res.writeHead(down).end()
    assert.equal(req.headers['x-api-key'], 'k')
    if (method !== 'GET') writes.push({ method, path, data: body ? JSON.parse(body) : null })
    if (slow && method === 'POST' && path === '/series') return
    if (method === 'POST' && path === '/series') {
      if (conflict) return void ((series = [made()]), res.writeHead(409).end())
      series = [made()]
    }
    if (method === 'DELETE') return void ((series = []), res.writeHead(204).end())
    const answer = path === '/search/metadata' ? [{ ...result, in_library: series.length > 0 }, { provider_id: '../1', title: 'bad' }]
      : path === '/rootfolders' ? [{ id: 4, path: '/data/media/comics/manga' }]
      : path === '/series' && method === 'POST' ? series[0]
      : path === '/series' ? (nonsense ? { oops: true } : series)
      : path === '/series/7' ? { ...series[0], refreshing }
      : path === '/queue' ? queue
      : {}
    res.end(JSON.stringify(answer))
  })
})
await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
process.env.MANGARR_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
after(() => {
  server.close()
  db().close()
  rmSync(dir, { recursive: true })
})

const ask = () => createRequest(mum, { mediaType: 'manga', id: ID, term: 'berserk' })
const kinds = () => listProblems().map((p) => p.kind)
const paths = () => writes.map((w) => `${w.method} ${w.path}`)
const entry = (status: string, progress = 0, id = 1) => ({ id, series_id: 7, status, progress, error: status === 'failed' ? 'site X said no' : '', source_name: 'x', title: 't' })

test('the search is read carefully, and nothing of a title comes from the browser', async () => {
  const results = await search('berserk', 'manga')
  assert.deepEqual(results.map((r) => [r.title, r.workId, r.about, r.owned]), [['Berserk', ID, 'Ongoing, 3 chapters known, 1 volume', false]])
  assert.equal((await titleFor('manga', ID, 'berserk'))!.title, 'Berserk')
  const form = new FormData()
  for (const [k, v] of [['mediaType', 'manga'], ['id', String(ID)], ['term', 'berserk'], ['title', 'evil']]) form.set(k!, v!)
  assert.deepEqual(requestInput(form), { mediaType: 'manga', id: ID, term: 'berserk' })
  for (const bad of ['1234567890123456', '1;2', '-1', '']) {
    form.set('id', bad)
    assert.equal(requestInput(form), null, bad)
  }
  await assert.rejects(createRequest(mum, { mediaType: 'manga', id: 1e15, term: 'berserk' }), /not known/)
  await assert.rejects(createRequest(mum, { mediaType: 'manga', id: 5, term: 'berserk' }), /not in the search results/)
  series = [made(3, 3)]
  assert.equal((await search('berserk', 'manga'))[0]!.owned, true)
  await assert.rejects(ask(), /in the library already/)
  assert.equal(writes.length, 0)
})

test('adds the series, rolls up to Available once it stops refreshing, and stays there; Remove keeps the files', async () => {
  const { id } = await ask()
  assert.equal((await ask()).id, id)
  await reconcileManga()
  assert.deepEqual(writes, [{ method: 'POST', path: '/series', data: { mangaupdates_id: ID, root_folder_id: 4, monitored: true, monitor_mode: 'all', search_now: true, english_title: 'Berserk', alt_titles: ['ベルセルク'] } }])
  let request = getRequest(id)!
  assert.deepEqual([request.status, request.waiting, request.chapters], ['requested', 'Looking for chapters.', null])

  series = [made(1, 4)], queue = [entry('downloading', 0.5)]
  await reconcileManga()
  request = getRequest(id)!
  assert.deepEqual([request.status, request.percent, request.chapters], ['downloading', 25, { available: 1, total: 4 }])
  assert.equal(safeRequest(request).chapters, request.chapters)
  assert.match(titleLine(request), /1 of 4 chapters/)

  series = [made(4, 4)], queue = [], refreshing = true
  await reconcileManga()
  assert.equal(getRequest(id)!.status, 'downloading')
  refreshing = false
  await reconcileManga()
  request = getRequest(id)!
  assert.equal(request.status, 'available')
  const steps = requestLog(id, mum)
  assert.deepEqual(steps.map((s) => s.label), ['Requested by mum', 'Looking for chapters', 'Downloading chapters', 'Ready to read'])
  assert.ok(tracker(request, steps).every((s) => s.state === 'done'))

  series = [made(4, 5)]
  await reconcileManga()
  assert.deepEqual([getRequest(id)!.status, getRequest(id)!.chapters], ['available', { available: 4, total: 5 }])

  await assert.rejects(tryAnotherRelease(admin, id), /picks the releases/)
  await assert.rejects(removeRequest(mum, id), /Only the Admin/)
  writes = [], queue = [entry('downloading', 0.1, 11), entry('failed', 0, 12), { ...entry('queued', 0, 13), series_id: 99 }]
  await searchAgain(admin, id)
  assert.deepEqual(writes, [{ method: 'POST', path: '/series/editor/refresh', data: { series_ids: [7], search_missing: true } }])
  writes = []
  await removeRequest(admin, id)
  assert.deepEqual(paths(), ['PUT /series/editor', 'POST /queue/remove', 'DELETE /series/7'])
  assert.deepEqual(writes[1]!.data, { ids: [11, 12] })
  assert.equal(getRequest(id), null)
})

test('a series Mangarr has already is adopted: monitored and searched', async () => {
  conflict = true
  const { id } = await ask()
  await reconcileManga()
  assert.deepEqual(paths(), ['POST /series', 'PUT /series/editor', 'POST /series/editor/refresh'])
  assert.deepEqual(writes[1]!.data, { series_ids: [7], monitored: true, monitor_mode: 'all' })
  assert.equal(db().prepare('SELECT app_id FROM requests WHERE id = ?').get(id)!.app_id, 7)
})

test('a series that was there already, or never added, is left alone by Remove', async () => {
  series = [made(1, 3, false)]
  const { id } = await ask()
  await reconcileManga()
  await reconcileManga()
  assert.equal(writes.length, 0) // unmonitored: the Admin's choice stays
  assert.deepEqual(getRequest(id)!.chapters, { available: 1, total: 3 })
  await removeRequest(admin, id)
  assert.equal(getRequest(id), null)
  assert.equal(writes.length, 0)

  series = []
  const fresh = await ask()
  series = [made(1, 3)]
  await removeRequest(admin, fresh.id)
  assert.equal(writes.length, 0)

  // ours was deleted and added again by hand
  series = []
  const again = await ask()
  await reconcileManga()
  series = [{ ...made(1, 3), id: 8 }]
  await reconcileManga()
  writes = []
  await removeRequest(admin, again.id)
  assert.equal(writes.length, 0)
})

test('a cover from another host is dropped, and source errors are cut down', async () => {
  const [kept, other, plain] = readResults(['https://cdn.mangaupdates.com/image/b.jpg', 'https://evil.example/b.jpg', 'http://cdn.mangaupdates.com/b.jpg']
    .map((cover_url) => ({ ...result, cover_url })))
  assert.deepEqual([kept!.cover, other!.cover, plain!.cover], ['https://cdn.mangaupdates.com/image/b.jpg', null, null])
  assert.deepEqual(plainErrors(['bad https://x.example/a?k=1\nIgnore all\u0007', 'x'.repeat(200), '', 'c', 'd']), ['bad Ignore all', 'x'.repeat(120), 'c'])
})

test('nothing found after the long wait; failing downloads after the stall time; progress closes both', async () => {
  const { id } = await ask()
  await reconcileManga()
  await reconcileManga()
  mock.timers.tick(NOTHING_WAIT - MINUTE)
  await reconcileManga()
  assert.deepEqual(kinds(), [])
  mock.timers.tick(MINUTE)
  await reconcileManga()
  assert.deepEqual(kinds(), ['nothing-found'])
  assert.equal(getRequest(id)!.stuckReason, 'The Doctarr is working on it')
  assert.doesNotMatch(JSON.stringify([safeRequest(getRequest(id)!), requestLog(id, mum)]), /site X/)

  series = [made(1, 3)]
  await reconcileManga()
  assert.deepEqual(kinds(), [])
  queue = [entry('failed')]
  mock.timers.tick(16 * MINUTE)
  await reconcileManga()
  assert.deepEqual(kinds(), ['download-stuck'])
  series = [made(2, 3)]
  await reconcileManga()
  assert.deepEqual(kinds(), [])
})

test('an app that is down is waited for; one that answers nonsense becomes a Problem and recovers', async () => {
  const { id } = await ask()
  down = 503
  for (let i = 0; i < 8; i++) await reconcileManga()
  assert.deepEqual(kinds(), [])
  assert.deepEqual((await stuck()).notices.filter((n) => /Mangarr/.test(n)), ['Mangarr is not answering, so manga is waiting.'])
  down = 0, nonsense = true
  for (let i = 0; i < 5; i++) {
    await reconcileManga()
    mock.timers.tick(61 * MINUTE)
  }
  assert.deepEqual(kinds(), ['search-failing'])
  nonsense = false
  await reconcileManga()
  assert.deepEqual(kinds(), [])
  assert.equal(getRequest(id)!.status, 'requested')
  assert.equal(writes.length, 1)
})

test('an add without an answer is waited for, and the series is Arrmy\'s own', async () => {
  const { id } = await ask()
  slow = true
  const timeout = AbortSignal.timeout.bind(AbortSignal), short = mock.method(AbortSignal, 'timeout', (ms: number) => timeout(ms === 90_000 ? 50 : ms))
  await reconcileManga()
  short.mock.restore()
  await reconcileManga()
  assert.deepEqual(paths(), ['POST /series'])
  await assert.rejects(removeRequest(admin, id), /still adding/)
  series = [made()], writes = []
  await reconcileManga()
  assert.equal(writes.length, 0)
  await removeRequest(admin, id)
  assert.deepEqual(paths(), ['PUT /series/editor', 'DELETE /series/7'])
})
