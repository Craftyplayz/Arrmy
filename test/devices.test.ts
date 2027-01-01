import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import fsp from 'node:fs/promises'
import { registerHooks, syncBuiltinESMExports } from 'node:module'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, beforeEach, mock, test } from 'node:test'
import { type Account, adminReady, createRequester, deleteRequester, listAccounts, resetPassword, signIn, syncAdmin } from '../src/lib/accounts.ts'
import { auditLog } from '../src/lib/audit.ts'
import { MAX_ATTEMPTS, sign } from '../src/lib/auth/rules.ts'
import { db } from '../src/lib/db.ts'
import { ebookPlace, KINDS, lookFor } from '../src/lib/devices/files.ts'
import { deviceOf, linkDevice, newCode, setSends, unlinkDevice, waitingCache } from '../src/lib/devices/index.ts'
import { CODE_LIFETIME, deviceName, FILES_PER_ANSWER, MAX_WRONG_CODES, rangeStart, safeSegment } from '../src/lib/devices/rules.ts'

// Next's request functions only work inside its server; here every request carries whatever cookie is in the jar
const jar = new Map<string, string>()
const fakes = {
  cookies: async () => ({ get: (name: string) => jar.has(name) ? { value: jar.get(name) } : undefined }),
  headers: async () => new Headers(),
  redirect: (to: string) => { throw new Error(`redirect ${to}`) },
  notFound: () => { throw new Error('not found') },
  refresh: () => {},
}
Object.assign(globalThis, { fakes })
registerHooks({
  resolve: (specifier, context, next) => /^next\/(headers|navigation|cache)$/.test(specifier)
    ? { url: `data:text/javascript,export const { ${Object.keys(fakes)} } = globalThis.fakes`, shortCircuit: true }
    : next(specifier, context),
})
const { accountOrRefusal } = await import('../src/lib/auth/session.ts')
const actions = await import('../src/app/account/actions.ts')
const { POST: link } = await import('../src/app/api/device/link/route.ts')
const { GET: waiting } = await import('../src/app/api/device/waiting/route.ts')
const { default: handler } = await import('../src/pages/api/device/files/[id].ts')
const { POST: delivered } = await import('../src/app/api/device/files/[id]/delivered/route.ts')

const dir = mkdtempSync(join(tmpdir(), 'arrmy-devices-')), secret = 'x'.repeat(32)
Object.assign(process.env, { ARRMY_DB: join(dir, 'arrmy.db'), SESSION_SECRET: secret, ADMIN_USERNAME: 'Boss', ADMIN_PASSWORD: 'first password', MANGARR_API_KEY: 'k', KAPOWARR_API_KEY: 'k' })
let volumes: object[] = []
let series: object[] = [], down = false
const server = createServer((req, res) => (down ? res.writeHead(503).end()
  : res.end(JSON.stringify(req.url!.startsWith('/api/volumes') ? { error: null, result: volumes } : series))))
await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
process.env.MANGARR_URL = process.env.KAPOWARR_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
await adminReady()

let mum: Account, dad: Account, books: string, manga: string, run = 0
const wan = { ip: '203.0.113.9', tunnel: true }
beforeEach(async () => {
  mock.timers.reset()
  jar.clear()
  down = false
  db().exec("DELETE FROM requests; DELETE FROM accounts WHERE role = 'requester'; DELETE FROM devices; DELETE FROM device_codes; DELETE FROM device_files; DELETE FROM sign_in_attempts; DELETE FROM audit_log")
  await createRequester('Boss', 'mum', 'mums password')
  await createRequester('Boss', 'dad', 'dads password')
  ;[mum, dad] = ['mum', 'dad'].map((name) => listAccounts().find((a) => a.username === name)!) as [Account, Account]
  books = KINDS.ebook!.root = join(dir, `${++run}`, 'books')
  manga = KINDS.manga!.root = join(dir, `${run}`, 'manga')
  mkdirSync(books, { recursive: true })
  mkdirSync(manga, { recursive: true })
  series = [{ id: 7, mangaupdates_id: 55, folder_name: 'Berserk' }]
})
after(() => {
  server.close()
  files.closeAllConnections()
  files.close()
  db().close()
  rmSync(dir, { recursive: true })
})

const put = (path: string, content = 'content') => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, content) }
const request = (by: string, type: string, title: string, { available = true, external = 0 } = {}) => Number(db().prepare(
  `INSERT INTO requests (media_type, external_id, title, requested_by, requested_at, asked_at, available_at) VALUES (?, ?, ?, ?, 1, 1, ?)`)
  .run(type, external || run * 1000 + title.length, title, by, available ? 1 : null).lastInsertRowid)
const ebook = (by: string, title: string, author: string, available = true) => {
  const id = request(by, 'ebook', title, { available, external: Math.floor(Math.random() * 1e9) })
  db().prepare('INSERT INTO request_books (request_id, work_id, title, author, available_at) VALUES (?, 1, ?, ?, ?)').run(id, title, author, available ? 1 : null)
  return id
}
const post = (body: unknown, ip = wan.ip) => link(new Request('https://x/api/device/link', { method: 'POST', headers: { 'cf-connecting-ip': ip }, body: JSON.stringify(body) }))
const linked = (account: Account) => (linkDevice(newCode(account).code, 'Kindle', wan) as { token: string }).token
const as = (token: string, extra = {}) => new Request('https://x/', { headers: { authorization: `Bearer ${token}`, ...extra } })
// the download answers through Node's own response, so it is asked over real http
const files = createServer((req, res) => void handler(Object.assign(req, { query: { id: decodeURIComponent(req.url!.slice(1)) } }) as never, res as never))
await new Promise<void>((ok) => files.listen(0, '127.0.0.1', ok))
const file = (request: Request, { id }: { id: string }, method = 'GET') =>
  fetch(`http://127.0.0.1:${(files.address() as AddressInfo).port}/${encodeURIComponent(id)}`, { method, headers: request.headers })
const on = (id: string) => ({ id, params: Promise.resolve({ id }) })
/** Without the answer kept for 30 seconds, which has a test of its own. */
const list = async (token: string) => {
  waitingCache().clear()
  return sync(token)
}
const sync = async (token: string) => (await (await waiting(as(token), {})).json()).files as { id: string; kind: string; path: string; size: number }[]
const actionsLogged = () => auditLog().map((row) => row.action)

test('a code links once, whatever the case it is typed in, and only hashes are kept', async () => {
  const { code } = newCode(mum)
  assert.match(code, /^[2-9A-HJKMNP-Z]{8}$/)
  const answer = await post({ code: ` ${code.toLowerCase().slice(0, 4)}-${code.slice(4)}`, name: 'Paperwhite\n5' })
  assert.equal(answer.status, 200)
  assert.equal(answer.headers.get('set-cookie'), null)
  const { token } = await answer.json()
  assert.ok(token.length > 43)
  assert.deepEqual([(await waiting(as(token), {})).status, deviceOf(mum.id)!.name], [200, 'Paperwhite 5'])
  assert.ok(deviceOf(mum.id)!.seen_at)

  const again = await post({ code, name: 'x' })
  assert.deepEqual([again.status, await again.json()], [401, { error: 'code' }])

  const fresh = newCode(mum).code
  const everything = db().prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()
    .flatMap(({ name }) => db().prepare(`SELECT * FROM "${name}"`).all().flatMap((row) => Object.values(row)))
    .map((value) => (value instanceof Uint8Array ? Buffer.from(value).toString('latin1') : String(value))).join('\n')
  for (const kept of [token, token.split('.')[1], code, fresh]) assert.equal(everything.includes(kept), false)
  assert.ok(everything.includes('Device linked'))
})

test('a code expires after 10 minutes, and a new one ends the one before', () => {
  mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const old = newCode(mum).code, late = newCode(mum).code
  assert.equal(linkDevice(old, 'x', wan), 'code')
  mock.timers.tick(CODE_LIFETIME)
  assert.equal(linkDevice(late, 'x', wan), 'code')
  const { code } = newCode(mum)
  mock.timers.tick(CODE_LIFETIME - 1)
  assert.ok(typeof linkDevice(code, 'x', wan) === 'object')
})

test('five wrong tries end a code; wrong codes elsewhere do not touch it', () => {
  const wrongFor = (code: string) => code.slice(0, 7) + (code[7] === 'A' ? 'B' : 'A')
  const { code } = newCode(mum), other = newCode(dad).code
  for (let i = 0; i < 4; i++) assert.equal(linkDevice(wrongFor(code), 'x', wan), 'code')
  assert.equal(typeof linkDevice(code, 'x', wan), 'object')
  const next = newCode(mum).code
  for (let i = 0; i < 5; i++) assert.equal(linkDevice(wrongFor(next), 'x', { ip: `198.51.100.${i}`, tunnel: true }), 'code')
  assert.equal(linkDevice(next, 'x', wan), 'code')
  assert.equal(typeof linkDevice(other, 'x', { ip: '198.51.100.9', tunnel: true }), 'object')
})

test('wrong codes lock the address and then the tunnel, apart from signing in', async () => {
  for (let i = 0; i < MAX_ATTEMPTS; i++) assert.equal((await post(i ? { code: 'WRONG' } : 'nonsense')).status, 401)
  const { code } = newCode(mum), locked = await post({ code })
  assert.deepEqual([locked.status, await locked.json()], [429, { error: 'tries' }])
  assert.ok('session' in await signIn('mum', 'mums password', wan))
  const add = db().prepare("INSERT INTO sign_in_attempts VALUES ('link:tunnel', ?)")
  db().exec('BEGIN')
  for (let i = MAX_ATTEMPTS; i < MAX_WRONG_CODES; i++) add.run(Date.now())
  db().exec('COMMIT')
  assert.equal((await post({ code }, '198.51.100.1')).status, 429)
  assert.equal(typeof linkDevice(code, 'x', { ip: '192.168.16.20', tunnel: false }), 'object')
})

test('no token, a wrong one, a session cookie: 401. A token is no session either', async () => {
  const token = linked(mum), session = (await signIn('mum', 'mums password', wan)) as { session: string }
  const refused = [new Request('https://x/'), as('nonsense'), as(token.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A'))), as(token.replace(/^\d+/, String(dad.id))),
    new Request('https://x/', { headers: { cookie: `arrmy_session=${sign('session', session.session, secret)}` } })]
  jar.set('arrmy_session', sign('session', session.session, secret))
  for (const bad of refused) {
    for (const answer of [await waiting(bad, {}), await file(bad, on('x')), await delivered(bad, on('x'))]) {
      assert.deepEqual([answer.status, await answer.json()], [401, { error: 'token' }])
    }
  }
  assert.equal((await accountOrRefusal(new Request('https://x/')) as Account).username, 'mum') // the cookie itself was good
  jar.clear()
  assert.equal((await accountOrRefusal(as(token)) as Response).status, 401)
})

test('unlinking, linking another, a password reset, a changed Admin password and deletion end the token', async () => {
  const works = async (token: string) => (await waiting(as(token), {})).status === 200
  const first = linked(mum), second = linked(mum)
  assert.deepEqual([await works(first), await works(second)], [false, true])
  unlinkDevice(mum)
  unlinkDevice(mum)
  assert.equal(await works(second), false)
  assert.deepEqual(actionsLogged().slice(0, 3), ['Device unlinked', 'Device linked', 'Device linked'])

  const third = linked(mum), { code } = newCode(mum)
  await resetPassword('Boss', mum.id, 'another password')
  assert.equal(await works(third), false)
  assert.equal(linkDevice(code, 'x', wan), 'code')

  const fourth = linked(mum)
  deleteRequester('Boss', mum.id)
  assert.equal(await works(fourth), false)

  const boss = linked(listAccounts().find((a) => a.role === 'admin')!)
  assert.equal(await works(boss), true)
  process.env.ADMIN_PASSWORD = 'second password'
  await syncAdmin()
  assert.equal(await works(boss), false)
})

test('waiting: the account\'s own Available ebooks and manga, not yet delivered, while the switch is on', async () => {
  put(join(books, 'Jane Austen', 'Emma.epub'), 'emma')
  put(join(books, 'Jane Austen', 'Persuasion.epub'))
  put(join(books, 'Mary Shelley', 'Frankenstein.epub'))
  put(join(books, 'Bram Stoker', 'Dracula.pdf'))
  for (const name of ['Berserk - Ch. 0010.cbz', 'Berserk - Ch. 0002.cbz', 'notes.txt']) put(join(manga, 'Berserk', name))
  put(join(manga, 'Other', 'Other - Ch. 0001.cbz'))
  ebook('mum', 'Emma', 'Jane Austen')
  ebook('mum', 'Persuasion', 'Jane Austen', false)
  ebook('mum', 'Dracula', 'Bram Stoker')
  ebook('dad', 'Frankenstein', 'Mary Shelley')
  request('mum', 'manga', 'Berserk', { external: 55 })
  const token = linked(mum), files = await list(token)
  assert.deepEqual(files.map(({ kind, path }) => [kind, path]), [
    ['ebook', '- - Emma.epub'], ['manga', 'Berserk/Berserk - Ch. 0002.cbz'], ['manga', 'Berserk/Berserk - Ch. 0010.cbz'],
  ])
  assert.equal(files[0]!.size, 4)
  assert.equal((await lookFor(mum)).skipped, 1)
  assert.deepEqual((await list(token)).map((f) => f.id), files.map((f) => f.id))

  const mark = () => delivered(as(token), on(files[0]!.id))
  assert.deepEqual([(await mark()).status, (await mark()).status], [204, 204])
  assert.equal(actionsLogged().filter((a) => a === 'Sent to device').length, 1)
  assert.equal((await list(token)).length, 2)
  // the mark belongs to the account and the file, not to the Request
  db().prepare("DELETE FROM requests WHERE title = 'Emma'").run()
  ebook('mum', 'Emma', 'Jane Austen')
  assert.equal((await list(token)).length, 2)

  setSends(mum.id, false)
  assert.deepEqual(await list(token), [])
  setSends(mum.id, true)
  series = [{ id: 7, mangaupdates_id: 55, folder_name: '../books' }]
  assert.deepEqual(await list(token), [])
  ebook('mum', 'Frankenstein', 'Mary Shelley')
  down = true
  assert.deepEqual((await list(token)).map((f) => f.path), ['- - Frankenstein.epub'])
})

test('a series Request\'s ebooks go to a folder of the series, numbered as a Kindle keeps them', async () => {
  put(join(books, 'Enid Blyton', 'Five on a Hike Together.epub'))
  const id = request('mum', 'ebook', 'The Famous Five (series)')
  db().prepare("UPDATE requests SET scope = 'series' WHERE id = ?").run(id)
  db().prepare("INSERT INTO request_books (request_id, work_id, title, author, position, available_at) VALUES (?, 1, 'Five on a Hike Together', 'Enid Blyton', 10, 1)").run(id)
  assert.deepEqual((await list(linked(mum))).map((f) => f.path), ['The Famous Five/The Famous Five - 10 - Five on a Hike Together.epub'])
  const place = (position: number | null) => ebookPlace({ title: 'T', scope: 'series', request: 'S (series)', position }).name
  assert.deepEqual([place(1), place(11.5), place(null)], ['S - 01 - T', 'S - 11.5 - T', 'S - T'])
  assert.deepEqual(ebookPlace({ title: 'T', scope: 'author', request: 'A', position: 3 }), { folder: '', name: '- - T' })
})

test('comics: the account\'s own Available volumes, from inside the comics folder only', async () => {
  const comics = KINDS.comic!.root = join(dir, `${run}`, 'comics'), at = (folder: string) => `/data/media/comics/comics/${folder}`
  put(join(comics, 'Invincible', 'Volume 1 (2003)', 'Invincible Issue 1.cbz'))
  put(join(comics, 'Saga', 'Volume 1 (2012)', 'Saga Issue 1.cbz'))
  put(join(manga, 'Berserk', 'Ch 1.cbz'))
  volumes = [{ comicvine_id: 18166, folder: at('Invincible/Volume 1 (2003)') }, { comicvine_id: 46568, folder: at('Saga/Volume 1 (2012)') }]
  request('mum', 'comic', 'Invincible', { external: 18166 })
  request('dad', 'comic', 'Saga', { external: 46568 })
  const token = linked(mum), files = await list(token)
  assert.deepEqual(files.map(({ kind, path }) => [kind, path]), [['comic', 'Invincible Volume 1 (2003)/Invincible Issue 1.cbz']])
  assert.equal((await file(as(token), on(files[0]!.id))).status, 200)
  for (const folder of [at('../manga/Berserk'), '/data/media/comics/manga/Berserk', at(''), 7]) {
    volumes = [{ comicvine_id: 18166, folder }]
    assert.deepEqual(await list(token), [], String(folder))
  }
})

test('at most 200 files an answer, the rest after some are delivered', async () => {
  for (let i = 0; i < FILES_PER_ANSWER + 3; i++) put(join(manga, 'Berserk', `Berserk - Ch. ${String(i).padStart(4, '0')}.cbz`))
  request('mum', 'manga', 'Berserk', { external: 55 })
  const token = linked(mum), files = await list(token)
  assert.equal(files.length, FILES_PER_ANSWER)
  await delivered(as(token), on(files[0]!.id))
  assert.equal((await list(token)).at(-1)!.path, 'Berserk/Berserk - Ch. 0200.cbz')
})

test('a file comes whole or from where it was cut off, and only to its own account', async () => {
  const content = Buffer.from(Array.from({ length: 200_000 }, (_, i) => i % 251))
  mkdirSync(join(books, 'Jane Austen'))
  writeFileSync(join(books, 'Jane Austen', 'Emma.epub'), content)
  const id = ebook('mum', 'Emma', 'Jane Austen'), token = linked(mum), [emma] = await list(token)
  const get = (range?: string, who = token) => file(as(who, range ? { range } : {}), on(emma!.id))
  const whole = await get()
  assert.deepEqual([whole.status, whole.headers.get('content-length'), whole.headers.get('accept-ranges')], [200, '200000', 'bytes'])
  assert.ok(Buffer.from(await whole.arrayBuffer()).equals(content))
  const rest = await get('bytes=123456-')
  assert.deepEqual([rest.status, rest.headers.get('content-length'), rest.headers.get('content-range')], [206, '76544', 'bytes 123456-199999/200000'])
  assert.ok(Buffer.from(await rest.arrayBuffer()).equals(content.subarray(123456)))
  const past = await get('bytes=200000-')
  assert.deepEqual([past.status, past.headers.get('content-range')], [416, 'bytes */200000'])
  await (await get()).body!.cancel()
  const head = await file(as(token), on(emma!.id), 'HEAD')
  assert.deepEqual([head.status, head.headers.get('content-length')], [200, '200000'])
  assert.equal((await file(as(token), on(emma!.id), 'DELETE')).status, 405)

  const dads = linked(dad)
  assert.equal((await get(undefined, dads)).status, 404)
  assert.equal((await delivered(as(dads), on(emma!.id))).status, 404)
  assert.equal((await file(as(token), on('../../arrmy.db'))).status, 404)
  db().prepare('UPDATE requests SET removing = 1 WHERE id = ?').run(id)
  assert.equal((await get()).status, 404)
})

test('the answer is shared and kept for 30 seconds, until a delivery, the switch or unlinking', async () => {
  mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const walks = mock.method(KINDS.ebook!, 'find')
  put(join(books, 'Jane Austen', 'Emma.epub'))
  put(join(books, 'Jane Austen', 'Persuasion.epub'))
  ebook('mum', 'Emma', 'Jane Austen')
  const token = linked(mum), [[emma]] = await Promise.all([sync(token), sync(token), lookFor(mum)])
  ebook('mum', 'Persuasion', 'Jane Austen')
  assert.deepEqual([(await sync(token)).length, walks.mock.callCount()], [1, 1])
  mock.timers.tick(30_000)
  assert.deepEqual([(await sync(token)).length, walks.mock.callCount()], [2, 2])
  await delivered(as(token), on(emma!.id))
  assert.deepEqual([(await sync(token)).map((f) => f.path), walks.mock.callCount()], [['- - Persuasion.epub'], 3])
  await delivered(as(token), on(emma!.id))
  await sync(token)
  assert.equal(walks.mock.callCount(), 3)
  for (const forget of [() => setSends(mum.id, true), () => unlinkDevice(mum)]) {
    await lookFor(mum)
    forget()
    assert.equal(waitingCache().has(mum.id), false)
  }
  walks.mock.restore()
})

test('a book someone adds to an author Request takes nothing from its owner, and comes once it is Available', async () => {
  put(join(books, 'Jane Austen', 'Emma.epub'))
  put(join(books, 'Jane Austen', 'Persuasion.epub'))
  const id = ebook('mum', 'Emma', 'Jane Austen'), token = linked(mum), [emma] = await list(token)
  db().prepare('UPDATE requests SET available_at = NULL WHERE id = ?').run(id)
  db().prepare("INSERT INTO request_books (request_id, work_id, title, author) VALUES (?, 2, 'Persuasion', 'Jane Austen')").run(id)
  assert.deepEqual((await list(token)).map((f) => f.id), [emma!.id])
  assert.equal((await file(as(token), on(emma!.id))).status, 200)
  db().prepare('UPDATE request_books SET available_at = 1 WHERE request_id = ?').run(id)
  assert.deepEqual((await list(token)).map((f) => f.path), ['- - Emma.epub', '- - Persuasion.epub'])
})

test('a deleted account\'s username cannot be taken while its Requests are there', async () => {
  const id = ebook('mum', 'Emma', 'Jane Austen')
  assert.match((await createRequester('Boss', 'mum', 'other password'))!, /is taken/)
  deleteRequester('Boss', mum.id)
  assert.match((await createRequester('Boss', 'MUM', 'other password'))!, /still Requests by an earlier account/)
  assert.equal(listAccounts().some((a) => a.username === 'MUM'), false)
  db().prepare('DELETE FROM requests WHERE id = ?').run(id)
  assert.equal(await createRequester('Boss', 'MUM', 'other password'), undefined)
})

test('chapters of the same name in different folders are kept apart on the device', async () => {
  for (const volume of ['Vol 1', 'vol 2']) put(join(manga, 'Berserk', volume, 'Ch 1.cbz'))
  put(join(manga, 'Berserk', 'Ch 2.cbz'))
  request('mum', 'manga', 'Berserk', { external: 55 })
  const token = linked(mum), chapters = await list(token), paths = chapters.map((f) => f.path)
  assert.equal(new Set(paths).size, 3)
  assert.equal(paths.filter((p) => /^Berserk\/Ch 1~[0-9a-f]{6}\.cbz$/.test(p)).length, 2)
  assert.ok(paths.includes('Berserk/Ch 2.cbz'))
  const first = chapters.find((f) => f.path.includes('~'))!
  await delivered(as(token), on(first.id))
  assert.deepEqual((await list(token)).map((f) => f.path).sort(), paths.filter((p) => p !== first.path).sort())
})

test('at most three downloads at once per account, given back at the end or when the device goes away', async () => {
  put(join(books, 'Jane Austen', 'Emma.epub'), 'x'.repeat(30_000_000)) // more than the sockets hold, so a download nobody reads goes on
  ebook('mum', 'Emma', 'Jane Austen')
  ebook('dad', 'Emma', 'Jane Austen')
  const token = linked(mum), dads = linked(dad), [emma] = await list(token), [his] = await list(dads)
  const get = () => file(as(token), on(emma!.id))
  const three = await Promise.all([get(), get(), get()]), fourth = await get()
  assert.deepEqual([fourth.status, await fourth.json()], [429, { error: 'tries' }])
  const other = await file(as(dads), on(his!.id))
  assert.equal(other.status, 200)
  await Promise.all([...three, other].map((r) => r.body!.cancel()))
  let again = await get()
  for (let i = 0; again.status === 429 && i < 50; i++) {
    await new Promise((ok) => setTimeout(ok, 20))
    again = await get()
  }
  assert.equal((await again.arrayBuffer()).byteLength, 30_000_000)
})

test('a file replaced since its first part comes whole, and one swapped between check and opening not at all', async () => {
  const path = join(books, 'Jane Austen', 'Emma.epub')
  put(path, 'first')
  ebook('mum', 'Emma', 'Jane Austen')
  const token = linked(mum), [emma] = await list(token)
  const get = (extra = {}) => file(as(token, extra), on(emma!.id))
  const etag = (await get()).headers.get('etag')!
  const rest = await get({ range: 'bytes=3-', 'if-range': etag })
  assert.deepEqual([rest.status, await rest.text()], [206, 'st'])
  put(path, 'second')
  const whole = await get({ range: 'bytes=3-', 'if-range': etag })
  assert.deepEqual([whole.status, await whole.text()], [200, 'second'])

  const real = fsp.open
  const swapped = mock.method(fsp, 'open', async (at: string, flags: number) => {
    renameSync(at, `${at}.old`)
    put(at, 'swapped')
    return real(at, flags)
  })
  syncBuiltinESMExports()
  try {
    assert.equal((await get()).status, 404)
    assert.equal(swapped.mock.callCount(), 1)
  } finally {
    swapped.mock.restore()
    syncBuiltinESMExports()
  }
  rmSync(path)
  mkdirSync(path)
  assert.equal((await get()).status, 404)
})

test('with the switch off, a listed file is not served', async () => {
  put(join(books, 'Jane Austen', 'Emma.epub'))
  ebook('mum', 'Emma', 'Jane Austen')
  const token = linked(mum), [emma] = await list(token)
  setSends(mum.id, false)
  assert.equal((await file(as(token), on(emma!.id))).status, 404)
  setSends(mum.id, true)
  assert.equal((await file(as(token), on(emma!.id))).status, 200)
})

test('a link that leads out of the library is refused, before and after it was listed', async () => {
  const outside = join(dir, `${run}`, 'outside')
  put(join(outside, 'Berserk - Ch. 0001.cbz'), 'secret')
  put(join(manga, 'Berserk', 'Berserk - Ch. 0001.cbz'))
  request('mum', 'manga', 'Berserk', { external: 55 })
  const token = linked(mum), [chapter] = await list(token)
  renameSync(join(manga, 'Berserk'), join(manga, 'Moved'))
  symlinkSync(outside, join(manga, 'Berserk'), 'junction')
  assert.equal((await file(as(token), on(chapter!.id))).status, 404)
  assert.deepEqual(await list(token), [])
})

test('the account page\'s actions act for the signed-in account and nobody else', async () => {
  for (const action of [actions.codeAction, actions.unlinkAction, () => actions.sendAction(undefined, new FormData())]) await assert.rejects(action(), /redirect \/sign-in/)
  const { session } = await signIn('mum', 'mums password', wan) as { session: string }
  jar.set('arrmy_session', sign('session', session, secret))
  const dads = linked(dad), code = /code is (\w{8})\./.exec(await actions.codeAction())![1]
  assert.equal(typeof linkDevice(code, 'Kindle', wan), 'object')
  await actions.sendAction(undefined, new FormData())
  await actions.unlinkAction()
  assert.equal(deviceOf(mum.id), undefined)
  assert.equal((await waiting(as(dads), {})).status, 200)
  assert.deepEqual(db().prepare("SELECT username, send_to_device AS sends FROM accounts WHERE role = 'requester' ORDER BY username").all().map((r) => [r.username, r.sends]), [['dad', 1], ['mum', 0]])
})

test('path segments are safe as file names, short enough, and stay apart', () => {
  const names = ['a/b\\c:d*e?f"g<h>i|j', '..', '...hidden', '../../etc/passwd', 'Wait... What', 'tab\tnul\0\u202e', '', ' . ', 'Emma. ', '日本語'.repeat(30), '😀'.repeat(60), '\ud800']
  for (const name of names) {
    for (const extension of ['', '.epub']) {
      const safe = safeSegment(name, extension)
      assert.doesNotMatch(safe, /[/\\:*?"<>|\p{C}]|^[.\s]|\.\.|[.\s]$/u, name)
      assert.ok(Buffer.byteLength(safe) <= 120 && safe.length > extension.length && safe.endsWith(extension), name)
    }
  }
  assert.equal(safeSegment('Berserk - Ch. 0154', '.cbz'), 'Berserk - Ch. 0154.cbz')
  const long = 'A very long title '.repeat(10), chapter = (n: string) => safeSegment(`${long}- Ch. ${n}`, '.cbz')
  assert.match(chapter('0154'), /Ch\. 0154~[0-9a-f]{6}\.cbz$/)
  assert.notEqual(safeSegment(`a${long}`), safeSegment(`b${long}`))
  assert.equal(deviceName('x'.repeat(100)).length, 60)
  assert.equal(deviceName({}), 'Device')
})

test('only "bytes=N-" is a range', () => {
  assert.equal(rangeStart('bytes=5-'), 5)
  for (const other of [null, '', 'bytes=-5', 'bytes=0-5', 'bytes=1-,3-', 'items=5-']) assert.equal(rangeStart(other), undefined)
})
