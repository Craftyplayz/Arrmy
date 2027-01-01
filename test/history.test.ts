import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { requestFor, watcherLine } from '../src/app/requests/view.ts'
import { db } from '../src/lib/db.ts'
import { unwatchedFirst } from '../src/lib/doctarr/rules.ts'
import { lastWatched, syncHistory, watchedBy } from '../src/lib/requests/history.ts'
import { getRequest, requestLog, stopFollowing } from '../src/lib/requests/index.ts'

const dir = mkdtempSync(join(tmpdir(), 'arrmy-history-'))
const DAY = 86_400_000, NOW = Math.floor(Date.now() / 1000)

const play = (row_id: number, media_type: string, rating_key: number, more: object = {}) => ({
  row_id, media_type, rating_key, friendly_name: 'Sam', user: 'sam99', grandparent_rating_key: '', parent_media_index: '', media_index: '',
  date: NOW - 600, stopped: NOW - 60, watched_status: 1, ...more,
})
const episode = (row_id: number, number: number) =>
  play(row_id, 'episode', 900 + number, { grandparent_rating_key: 20, parent_media_index: 1, media_index: number, stopped: NOW - 100 + number })
// newest first, as Tautulli answers
const history = [play(5, 'movie', 30), episode(4, 2), episode(3, 1), play(2, 'movie', 10), play(1, 'track', 40)]
const guids: Record<string, string[]> = { 10: ['imdb://tt1', 'tmdb://603'], 20: ['tmdb://5', 'tvdb://121361'], 30: ['tmdb://999'] }
const asked: string[] = []
const sonarr = { up: true, asked: 0 }

const server = createServer((req, res) => {
  if (req.url!.startsWith('/api/v3/episode')) {
    sonarr.asked++
    res.statusCode = sonarr.up ? 200 : 500
    return res.end(JSON.stringify([1, 2].map((episodeNumber) => ({ seasonNumber: 1, episodeNumber, airDateUtc: '2020-01-01T00:00:00Z' }))))
  }
  const url = new URL(req.url!, 'http://x'), cmd = url.searchParams.get('cmd'), key = url.searchParams.get('rating_key')
  asked.push(`${cmd} ${key ?? url.searchParams.get('after') ?? ''}`)
  assert.equal(req.headers['x-api-key'], 'k1')
  res.end(JSON.stringify({ response: { result: 'success', data: cmd === 'get_history' ? { data: history } : { guids: guids[key!] } } }))
})
await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
Object.assign(process.env, { ARRMY_DB: join(dir, 'arrmy.db'), TAUTULLI_URL: base, TAUTULLI_API_KEY: 'k1', SONARR_URL: base, SONARR_API_KEY: 'k1' })
after(() => {
  server.close()
  db().close()
  rmSync(dir, { recursive: true })
})

const admin = { id: 1, username: 'boss', role: 'admin' as const }, requester = { id: 2, username: 'kim', role: 'requester' as const }
const request = (type: string, externalId: number) => Number(db().prepare(`INSERT INTO requests (media_type, external_id, title, requested_by, requested_at, asked_at)
  VALUES (?, ?, 'T', 'kim', 1, 1)`).run(type, externalId).lastInsertRowid)

test('plays are stored once and matched to their Requests; a Requester learns nothing of them', async () => {
  const movie = request('movie', 603), show = request('tv', 121361)
  await syncHistory()
  await syncHistory()
  assert.equal(db().prepare('SELECT count(*) AS n FROM plays').get()!.n, 4) // not the music track
  assert.equal(asked.filter((a) => a.startsWith('get_metadata')).length, 3) // each title once
  assert.match(asked.at(-1)!, /^get_history \d{4}-\d\d-\d\d$/)
  assert.deepEqual(watchedBy(movie, admin).map((w) => watcherLine(w, 'movie').replace(/ on .*/, '')), ['Sam: last'])
  assert.deepEqual(watchedBy(show, admin).map((w) => [w.who, w.episodes]), [['Sam', 2]])
  assert.deepEqual(watchedBy(show, requester), [])
  assert.doesNotMatch(JSON.stringify([requestFor(false)(getRequest(movie)!), requestLog(movie, requester)]), /Sam/)
  // a play of a title with no Request is kept, for the disk listing and for a Request made later
  assert.ok(lastWatched('movie', 999))
  const later = request('movie', 999)
  await syncHistory()
  assert.equal(watchedBy(later, admin).length, 1)
})

test('disk: the longest unwatched first, a never watched title from the day it was added', () => {
  const at = (days: number) => new Date(Date.now() - days * DAY).toISOString()
  const order = unwatchedFirst([
    { name: 'watched yesterday', bytes: 9, added: at(900), lastWatched: at(1) },
    { name: 'new, never watched', bytes: 8, added: at(2), lastWatched: null },
    { name: 'old, never watched', bytes: 1, added: at(300), lastWatched: null },
    { name: 'watched long ago', bytes: 5, added: at(900), lastWatched: at(400) },
  ])
  assert.deepEqual(order.map((t) => t.name), ['watched long ago', 'old, never watched', 'new, never watched', 'watched yesterday'])
})

test('finishing the newest season turns follow on, also after Sonarr was down, and never after the Admin stopped it', async () => {
  const show = db().prepare("SELECT id FROM requests WHERE media_type = 'tv'").get()!.id as number
  const follow = () => db().prepare('SELECT follow FROM requests WHERE id = ?').get(show)!.follow
  db().prepare("UPDATE requests SET app_id = 7, seasons = '[1]' WHERE id = ?").run(show)
  sonarr.up = false
  await syncHistory()
  assert.equal(follow(), 0)
  sonarr.up = true
  await syncHistory()
  assert.equal(follow(), 1)
  assert.equal(getRequest(show)!.follows, true)
  assert.match(requestLog(show, requester).at(-1)!.label, /^Someone finished season 1,/)
  assert.doesNotMatch(JSON.stringify(requestLog(show, requester)), /Sam/)

  await assert.rejects(stopFollowing(requester, show), /Only the Admin/)
  await stopFollowing(admin, show)
  const before = sonarr.asked
  await syncHistory()
  assert.deepEqual([follow(), getRequest(show)!.follows, sonarr.asked], [-1, false, before])
})

test('plays stored without a length get it from one read of the whole history', async () => {
  db().exec('UPDATE plays SET seconds = NULL')
  history.forEach((p) => Object.assign(p, { play_duration: 90 }))
  const before = asked.length
  await syncHistory()
  assert.equal(asked[before], 'get_history ')
  assert.equal(db().prepare('SELECT count(*) AS n FROM plays WHERE seconds = 90').get()!.n, 4)
  assert.equal(db().prepare('SELECT count(*) AS n FROM plays WHERE seconds IS NULL').get()!.n, 0)
})
