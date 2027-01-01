import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { Account } from '../src/lib/accounts.ts'
import { auditLog } from '../src/lib/audit.ts'
import { db } from '../src/lib/db.ts'
import { applyChapters, applyCover, lackingBooks, lookUp } from '../src/lib/requests/shelf.ts'
import { chaptersFor, lacks } from '../src/lib/requests/shelfrules.ts'
import { allSteps } from '../src/lib/requests/store.ts'

const answer = (...chapters: [number, number][]) => ({
  runtimeLengthMs: chapters.at(-1)![0] + chapters.at(-1)![1],
  chapters: chapters.map(([startOffsetMs, lengthMs], i) => ({ startOffsetMs, lengthMs, title: `Chapter ${i + 1}` })),
})
const good = answer([0, 1_800_000], [1_800_000, 1_805_000])

test('chapters only for the same runtime, in order, covering the book; the last ends with the file', () => {
  assert.deepEqual(chaptersFor(good, 3600), [{ id: 0, start: 0, end: 1800, title: 'Chapter 1' }, { id: 1, start: 1800, end: 3600, title: 'Chapter 2' }])
  assert.equal(chaptersFor(good, 3580), null) // 25 s off
  assert.equal(chaptersFor(answer([0, 100_000]), 102), null) // a short book: 1 %
  for (const bad of [
    answer([60_000, 3_540_000]), answer([0, 1_000_000], [1_200_000, 2_400_000]), answer([1_800_000, 1_800_000], [0, 3_600_000]),
    answer([0, 0], [0, 3_600_000]), answer([-500, 1_800_500], [1_800_000, 1_800_000]), answer([0, 600], [500, 300], [300, 3_599_700]),
    { ...good, chapters: good.chapters.slice(0, 1) }, { error: 'Chapters not found' }, null,
  ]) assert.equal(chaptersFor(bad, 3600), null)
})

test('nothing is lacking that the item has, and one without audio has no chapters to lack', () => {
  assert.deepEqual(lacks({ coverPath: '/c.jpg', chapters: 3, duration: 10 }), { cover: false, chapters: false })
  assert.deepEqual(lacks({ coverPath: null, chapters: 0, duration: 0 }), { cover: true, chapters: false })
})

const dir = mkdtempSync(join(tmpdir(), 'arrmy-shelf-'))
const COVER = 'https://is1-ssl.mzstatic.com/a.jpg'
const sent: [string, unknown][] = []
const items: Record<string, { coverPath: string | null; chapters: unknown[]; duration: number; metadata: Record<string, string> }> = {
  bare: { coverPath: null, chapters: [], duration: 3600, metadata: { title: 'Emma', authorName: 'Jane Austen', asin: 'B000000001' } },
  full: { coverPath: '/c.jpg', chapters: [{}], duration: 3600, metadata: { asin: 'B000000002' } },
}
const server = createServer(async (req, res) => {
  let body = ''
  for await (const chunk of req) body += chunk
  const path = new URL(req.url!, 'http://x').pathname.replace('/api', '')
  if (req.method !== 'GET') {
    sent.push([`${req.method} ${path}`, body ? JSON.parse(body) : undefined])
    return void res.end('{"success":true}')
  }
  const out = path === '/libraries' ? { libraries: [{ id: 'lib', mediaType: 'book', folders: [{ fullPath: '/audiobooks' }] }] }
    : path === '/libraries/lib/items' ? { results: Object.entries(items).map(([id, m]) => ({ id, media: { coverPath: m.coverPath, numChapters: m.chapters.length, duration: m.duration } })) }
    : path === '/search/covers' ? { results: [COVER] }
    : path === '/search/chapters' ? good
    : { media: items[path.split('/').at(-1)!] }
  res.end(JSON.stringify(out))
})
await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
Object.assign(process.env, { ARRMY_DB: join(dir, 'arrmy.db'), ABS_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, ABS_API_KEY: 'a' })
const request = Number(db().prepare("INSERT INTO requests (media_type, external_id, title, requested_by, requested_at, asked_at) VALUES ('audiobook', 1, 'Emma', 'mum', 1, 1)").run().lastInsertRowid)
const add = db().prepare('INSERT INTO request_books (request_id, work_id, title, available_at, shown_as) VALUES (?, ?, ?, ?, ?)')
const book = (work: number, shownAs: string | null, available: number | null = 1) => Number(add.run(request, work, `Book ${work}`, available, shownAs).lastInsertRowid)
const bare = book(1, 'bare'), full = book(2, 'full'), unseen = book(3, null), coming = book(4, 'bare', null)
const boss = { username: 'boss', role: 'admin' } as Account
after(() => {
  server.close()
  db().close()
  rmSync(dir, { recursive: true })
})

test('only an Available audiobook of a Request that lacks something is listed and looked up', async () => {
  assert.deepEqual((await lackingBooks()).map((b) => [b.id, b.cover, b.chapters]), [[bare, true, true]])
  const found = await lookUp(bare)
  assert.deepEqual([found.covers, found.found?.length], [[COVER], 2])
  for (const id of [unseen, coming, 999]) await assert.rejects(lookUp(id), /not an Available/)
  assert.equal(sent.length, 0)
})

test('an apply posts only the cover or the chapters', async () => {
  await applyCover(boss, bare, COVER)
  assert.deepEqual(sent.splice(0), [['POST /items/bare/cover', { url: COVER }]])
  await applyChapters(boss, bare)
  assert.deepEqual(sent.splice(0), [['POST /items/bare/chapters', { chapters: chaptersFor(good, 3600) }]])
  assert.deepEqual(allSteps(request).map((s) => s.label), ['The Admin set the cover of Book 1', 'The Admin set the chapters of Book 1'])
  assert.equal(auditLog()[0].actor, 'boss')
})

test('a URL that was not found, a field the item has, or a Requester writes nothing', async () => {
  await assert.rejects(applyCover(boss, bare, 'http://192.168.0.1/x.jpg'), /no longer among/)
  await assert.rejects(applyCover(boss, full, COVER), /no longer among/)
  await assert.rejects(applyChapters(boss, full), /no chapters/)
  await assert.rejects(applyCover({ username: 'mum', role: 'requester' } as Account, bare, COVER), /Only the Admin/)
  assert.equal(sent.length, 0)
})
