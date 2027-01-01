import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { playNames, setPlaysAs } from '../src/lib/accounts.ts'
import { db } from '../src/lib/db.ts'
import { listenedIn, watchedIn } from '../src/lib/year.ts'
import { finishedBooks, listenedSeconds, previousYear, yearOf } from '../src/lib/yearrules.ts'

const dir = mkdtempSync(join(tmpdir(), 'arrmy-year-'))
const asked: string[] = []
let up = true
let users: object[] = []
const server = createServer((req, res) => {
  asked.push(`${req.method} ${req.url}`)
  res.statusCode = up ? 200 : 500
  if (req.url!.startsWith('/api/v2?cmd=get_users')) return res.end(JSON.stringify({ response: { result: 'success', data: users } }))
  res.end(JSON.stringify(req.url === '/api/users' ? { users: [{ id: 'u-kim', username: 'Kim' }, { id: 'u-pat', username: 'Pat' }, { id: 'u-pat2', username: 'PAT' }] }
    : req.url!.endsWith('/listening-stats') ? { days: { '2026-03-01': 3600, '2025-12-31': 60 } }
      : { mediaProgress: [{ mediaItemType: 'book', isFinished: true, duration: 100, finishedAt: new Date(2026, 5, 1).getTime() }] }))
})
await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
Object.assign(process.env, { ARRMY_DB: join(dir, 'arrmy.db'), ABS_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, ABS_API_KEY: 'k' })
after(() => {
  server.close()
  db().close()
  rmSync(dir, { recursive: true })
})

const account = (username: string, playsAs: string | null = null) => {
  const id = Number(db().prepare("INSERT INTO accounts (username, role, password_hash, plays_as) VALUES (?, 'requester', '', ?)").run(username, playsAs).lastInsertRowid)
  return { id, username, role: 'requester' as const }
}
let row = 0
const play = (who: string, type: 'movie' | 'tv', key: number, at: Date, complete = 1) =>
  db().prepare('INSERT INTO plays (row_id, who, media_type, rating_key, watched_at, complete, seconds) VALUES (?, ?, ?, ?, ?, ?, 1800)')
    .run(++row, who, type, key, at.getTime(), complete)

test("only the plays under the name the Admin chose count, never those under the username", () => {
  const kim = account('kim', 'Kim'), sam = account('sam'), jo = account('jo', 'Sam')
  play('Kim', 'movie', 1, new Date(2026, 1, 1))
  play('Kim', 'movie', 1, new Date(2026, 1, 2))
  play('Kim', 'tv', 2, new Date(2026, 1, 3))
  play('Kim', 'tv', 2, new Date(2026, 1, 4))
  play('Kim', 'movie', 3, new Date(2026, 1, 5), 0) // stopped early: its time counts, the film does not
  play('Sam', 'movie', 4, new Date(2026, 1, 6))
  assert.deepEqual(watchedIn(kim, 2026), { plays: 5, seconds: 9000, films: 1, shows: 1 })
  assert.equal(watchedIn(jo, 2026)!.films, 1)
  assert.equal(watchedIn(sam, 2026), null) // the name "Sam" is jo's, and a username claims nothing
})

test('a year runs from 00:00 on 1 January to 23:59 on 31 December, server time', () => {
  const ann = account('ann', 'ann')
  play('ann', 'movie', 5, new Date(2025, 11, 31, 23, 59, 59))
  play('ann', 'movie', 6, new Date(2026, 0, 1))
  assert.equal(watchedIn(ann, 2025)!.plays, 1)
  assert.equal(watchedIn(ann, 2026)!.plays, 1)
})

test('a bad year is the current one', () => {
  const now = new Date(2027, 0, 1)
  assert.equal(yearOf('2026', now), 2026)
  for (const bad of [undefined, '', 'x', '2019', '2028', '2026.5', '02026', ['2026', '2025']]) assert.equal(yearOf(bad, now), 2027)
  assert.deepEqual([previousYear(2021), previousYear(2020)], [2020, null])
})

test('listening: the days of the year, and books finished in it', () => {
  assert.equal(listenedSeconds({ '2025-12-31': 5, '2026-01-01': 7, '2026-12-31': 2 }, 2026), 9)
  const at = new Date(2026, 0, 1).getTime(), book = { mediaItemType: 'book', isFinished: true, finishedAt: at, duration: 10 }
  assert.equal(finishedBooks([book, { ...book, finishedAt: at - 1 }, { ...book, isFinished: false }, { ...book, mediaItemType: 'podcastEpisode' },
    { ...book, duration: 0, ebookProgress: 1 }], 2026), 1)
})

test('listening is read from the Audiobookshelf user of the account, and a dead Audiobookshelf only loses that part', async () => {
  const lee = account('lee'), kim = { id: 1, username: 'Kim', role: 'requester' as const }
  assert.equal(await listenedIn(lee, 2026), null)
  assert.equal(await listenedIn(kim, 2026), null) // a Requester never gets a user by its name alone
  assert.deepEqual(await listenedIn({ ...kim, role: 'admin' }, 2026), { seconds: 3600, books: 1 })
  // the Admin's name in another case is theirs when only one user carries it
  assert.deepEqual(await listenedIn({ ...kim, username: 'kim', role: 'admin' }, 2026), { seconds: 3600, books: 1 })
  assert.equal(await listenedIn({ ...kim, username: 'pat', role: 'admin' }, 2026), null)
  assert.equal(await listenedIn({ ...kim, username: 'kim' }, 2026), null)
  db().prepare("INSERT INTO shared_accounts VALUES (?, 'audiobookshelf', 'made', 'u-lee', NULL)").run(lee.id)
  await listenedIn(lee, 2026)
  assert.deepEqual(asked.slice(-2).sort(), ['GET /api/users/u-lee', 'GET /api/users/u-lee/listening-stats'])
  assert.ok(asked.every((a) => a.startsWith('GET ')))
  up = false
  assert.match(await listenedIn(lee, 2026) as string, /not answering/)
})

test('the Admin picks a Plex name only from those listed, and one name for one account', async () => {
  const pat = account('pat'), max = account('max')
  assert.match((await setPlaysAs('boss', pat.id, 'Nobody'))!, /nobody under/)
  play('Pat P', 'movie', 9, new Date(2026, 2, 1))
  assert.equal(await setPlaysAs('boss', pat.id, 'Pat P'), undefined)
  assert.match((await setPlaysAs('boss', max.id, 'Pat P'))!, /already chosen for pat/)
  assert.equal(watchedIn(pat, 2026)!.plays, 1)
  await setPlaysAs('boss', pat.id, '')
  assert.equal(watchedIn(pat, 2026), null)
})

test("Tautulli's active users can be chosen before they have watched anything; without Tautulli only recorded names", async () => {
  const abe = account('abe')
  users = [
    { friendly_name: 'New Nia', username: 'nia9', is_active: 1 }, { friendly_name: '', username: 'noname', is_active: 1 },
    { friendly_name: 'Pat P', username: 'pat', is_active: 1 }, { friendly_name: 'Local', username: 'Local', is_active: 1 },
    { friendly_name: 'Gone Gus', username: 'gus', is_active: 0 },
  ]
  Object.assign(process.env, { TAUTULLI_URL: process.env.ABS_URL, TAUTULLI_API_KEY: 'k1' })
  up = true
  const { names } = await playNames()
  assert.deepEqual(['New Nia', 'noname', 'Pat P', 'Local', 'Gone Gus'].map((n) => names.filter((x) => x === n).length), [1, 1, 1, 0, 0])
  assert.match(await setPlaysAs('boss', abe.id, 'Gone Gus') ?? '', /nobody under/)
  assert.equal(await setPlaysAs('boss', abe.id, 'New Nia'), undefined)
  up = false
  const down = (await playNames()).names
  assert.ok(down.includes('Pat P') && down.includes('New Nia')) // recorded, and already chosen
  assert.ok(!down.includes('noname'))
  assert.match(await setPlaysAs('boss', abe.id, 'noname') ?? '', /nobody under/)
})
