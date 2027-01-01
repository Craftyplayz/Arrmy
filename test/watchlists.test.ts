import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, mock, test } from 'node:test'
import { type Account, resetPassword } from '../src/lib/accounts.ts'
import { auditLog } from '../src/lib/audit.ts'
import { db } from '../src/lib/db.ts'
import { shared } from '../src/lib/requests/store.ts'
import { plexFeedId, traktSlug } from '../src/lib/requests/watchlistrules.ts'
import { linkWatchlist, syncWatchlists, unlinkWatchlist, watchlistsOf } from '../src/lib/requests/watchlists.ts'

const FEED = '0123abcd-4567-89ef-0123-456789abcdef'
let movies: number[] = [], feed: object[] = [], fail = 0
const asked: string[] = []

const server = createServer((req, res) => {
  const url = new URL(req.url!, 'http://x'), path = url.pathname, q = url.searchParams
  asked.push(path)
  const send = (data: unknown, headers: Record<string, string> = {}) => res.writeHead(200, headers).end(JSON.stringify(data))
  if (path.startsWith('/api/v3/movie/lookup')) return send({ tmdbId: Number(q.get('tmdbId')), title: 'Film' })
  if (path.startsWith('/api/v3/series/lookup')) {
    const tvdbId = Number(q.get('term')!.slice(5))
    return send([{ tvdbId, title: 'Show', seasons: [0, 1, 2].map((seasonNumber) => ({ seasonNumber })) }])
  }
  if (fail) return res.writeHead(fail).end('no')
  // Trakt: one movie a page, no shows
  if (path.startsWith('/users/')) {
    assert.deepEqual([req.headers['trakt-api-key'], req.headers['trakt-api-version']], ['client-1', '2'])
    if (path.includes('/shows/')) return send([])
    const page = Number(q.get('page'))
    return send(movies.slice(page - 1, page).map((tmdb) => ({ movie: { ids: { tmdb: tmdb || null } } })), { 'X-Pagination-Page-Count': String(movies.length || 1) })
  }
  // the feed redirects once, and has a second page
  if (path === `/${FEED}`) return res.writeHead(302, { location: '/file' }).end()
  assert.equal(req.headers['x-plex-token'], path.startsWith('/library') ? 'owner-token' : undefined)
  if (path === '/file') return send({ items: feed.slice(0, 1), links: feed.length > 1 ? { next: '/next' } : {} })
  if (path === '/next') return send({ items: feed.slice(1) })
  if (path === '/library/sections/watchlist/all') return send({ MediaContainer: { totalSize: 1, Metadata: [{ ratingKey: 'abc' }] } })
  if (path === '/library/metadata/abc') return send({ MediaContainer: { Metadata: [{ type: 'movie', Guid: [{ id: 'imdb://tt1' }, { id: 'tmdb://77' }] }] } })
  res.writeHead(404).end()
})
await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

const dir = mkdtempSync(join(tmpdir(), 'arrmy-watchlists-'))
Object.assign(process.env, {
  ARRMY_DB: join(dir, 'arrmy.db'), TRAKT_URL: url, PLEX_RSS_URL: url, PLEX_DISCOVER_URL: url, RADARR_URL: url, SONARR_URL: url,
  TRAKT_CLIENT_ID: 'client-1', PLEX_TOKEN: 'owner-token', TMDB_API_KEY: '', RADARR_API_KEY: 'k', SONARR_API_KEY: 'k',
})
const admin: Account = { id: 1, username: 'boss', role: 'admin' }, mum: Account = { id: 2, username: 'mum', role: 'requester' }
for (const a of [admin, mum]) db().prepare("INSERT INTO accounts (id, username, role, password_hash) VALUES (?, ?, ?, '')").run(a.id, a.username, a.role)
after(() => {
  server.close()
  db().close()
  rmSync(dir, { recursive: true })
})
beforeEach(() => {
  db().exec('DELETE FROM watchlists; DELETE FROM requests')
  movies = []; feed = []; fail = 0; asked.length = 0
})

const requests = () => db().prepare('SELECT media_type AS type, external_id AS id, requested_by AS by, seasons, follow FROM requests ORDER BY external_id').all().map((r) => Object.values(r))
const state = (account = mum) => watchlistsOf(account)[0]!

test('only a Trakt username or address, and only a Plex feed link, are taken', () => {
  for (const [input, slug] of [['Sam_1', 'sam_1'], [' sam-b\n', 'sam-b'], ['https://trakt.tv/users/Sam', 'sam'], ['https://app.trakt.tv/users/sam/watchlist', 'sam'], ['https://trakt.tv/users/sam/', 'sam']]) {
    assert.equal(traktSlug(input), slug, input)
  }
  for (const input of ['', '-sam', 'a'.repeat(65), 'sam/..', '..', 'sam?x=1', 'sam#x', 'sam@evil.com', 'sa\r\nm', 'säm', '\u212Aelvin', 'http://trakt.tv/users/sam',
    'https://evil.com/users/sam', 'https://trakt.tv.evil.com/users/sam', 'https://trakt.tv@evil.com/users/sam', 'https://user@trakt.tv/users/sam', 'https://trakt.tv:8/users/sam',
    'https://trakt.tv/users/sam/../../x', 'https://trakt.tv/users/sam?x', 'https://trakt.tv/users/', 5, null]) {
    assert.equal(traktSlug(input), null, String(input))
  }
  assert.equal(plexFeedId(`https://rss.plex.tv/${FEED}/`), FEED)
  for (const input of [FEED, `http://rss.plex.tv/${FEED}`, `https://evil.com/${FEED}`, `https://rss.plex.tv.evil.com/${FEED}`, `https://rss.plex.tv@evil.com/${FEED}`,
    `https://rss.plex.tv/${FEED}?a=1`, `https://rss.plex.tv/${FEED}#a`, `https://rss.plex.tv/../${FEED}`, `https://rss.plex.tv/${FEED}/x`, `https://rss.plex.tv/${FEED.slice(0, 19)}`,
    `https://rss.plex.tv/${FEED}\r\nX: 1`, `https://rss.plex.tv/${'é'.repeat(30)}`, null]) {
    assert.equal(plexFeedId(input), null, String(input))
  }
})

test('the first read only remembers; a later entry is requested once, in its account\'s name', async () => {
  movies = [10, 0, 11]
  assert.equal(linkWatchlist(mum, 'trakt', 'https://trakt.tv/users/Mum'), undefined)
  await syncWatchlists()
  assert.deepEqual(requests(), [])
  assert.ok(asked.includes('/users/mum/watchlist/movies/added'))
  assert.equal(asked.filter((p) => p.includes('/movies/')).length, 3) // every page

  movies = [10, 0, 11, 12]
  await syncWatchlists()
  assert.deepEqual(requests(), [['movie', 12, 'mum', null, 0]])
  assert.deepEqual([state().requested, state().error, state().ref], [1, null, 'mum'])
  // not again, also after its Request is removed, and after the same list is saved again
  db().exec('DELETE FROM requests')
  linkWatchlist(mum, 'trakt', 'mum')
  await syncWatchlists()
  assert.deepEqual(requests(), [])
})

test('a failing or empty read changes nothing, and an empty one is no first read', async () => {
  const say = mock.method(console, 'error', () => {})
  linkWatchlist(mum, 'trakt', 'mum')
  await syncWatchlists() // empty
  movies = [10]
  fail = 500
  await syncWatchlists()
  assert.match(state().error!, /could not be read/)
  assert.equal(state().baselined, 0)
  fail = 0
  await syncWatchlists()
  assert.deepEqual([requests(), state().baselined, state().error], [[], 1, null])
  for (const status of [404, 429, 0]) {
    if (status) fail = status
    else { fail = 0; movies = [] }
    await syncWatchlists()
    assert.equal(db().prepare('SELECT count(*) AS n FROM watchlist_items').get()!.n, 1)
  }
  movies = [10]
  await syncWatchlists()
  assert.deepEqual(requests(), [])
  say.mock.restore()
})

test('a Plex feed: redirect, both pages, guids; its id is never shown, logged or audited', async () => {
  const say = mock.method(console, 'error', () => {})
  feed = [{ category: 'movie', guids: ['imdb://tt1', 'tmdb://5'] }]
  linkWatchlist(mum, 'plex', `https://rss.plex.tv/${FEED}`)
  await syncWatchlists()
  feed.push({ category: 'show', guids: ['tmdb://9', 'tvdb://121361'] }, { category: 'movie', guids: ['tmdb://603'] },
    { category: 'movie', guids: ['imdb://tt2'] }, { category: 'artist', guids: ['tmdb://8'] })
  await syncWatchlists()
  // the show as the title page ticks it: every season but the specials, and new ones
  assert.deepEqual(requests(), [['movie', 603, 'mum', null, 0], ['tv', 121361, 'mum', '[1,2]', 1]])
  fail = 404
  await syncWatchlists()
  assert.match(state().error!, /no longer answers/)
  unlinkWatchlist(mum, 'plex')
  assert.doesNotMatch(JSON.stringify([auditLog(), say.mock.calls.map((c) => c.arguments), watchlistsOf(mum)]), new RegExp(FEED))
  say.mock.restore()
})

test('an entry only known by IMDb is looked up at TMDB', async () => {
  const real = globalThis.fetch
  const tmdb = mock.method(globalThis, 'fetch', (input: string | URL, init?: RequestInit) =>
    String(input).startsWith('https://api.themoviedb.org/') ? Promise.resolve(Response.json({ movie_results: [{ id: 42 }] })) : real(input, init))
  process.env.TMDB_API_KEY = 't'
  feed = [{ category: 'movie', guids: ['tmdb://5'] }]
  linkWatchlist(mum, 'plex', `https://rss.plex.tv/${FEED}`)
  await syncWatchlists()
  feed.push({ category: 'movie', guids: ['imdb://tt2'] })
  await syncWatchlists()
  assert.deepEqual(requests(), [['movie', 42, 'mum', null, 0]])
  process.env.TMDB_API_KEY = ''
  tmdb.mock.restore()
})

test('the owner\'s own watchlist is the Admin\'s alone', async () => {
  assert.ok(linkWatchlist(mum, 'plex-own', ''))
  assert.deepEqual(watchlistsOf(mum), [])
  // not even from a row that should not be there
  db().prepare("INSERT INTO watchlists (account_id, source, ref, baselined) VALUES (2, 'plex-own', '', 1)").run()
  await syncWatchlists()
  assert.deepEqual([asked, requests()], [[], []])
  assert.equal(linkWatchlist(admin, 'plex-own', undefined), undefined)
  await syncWatchlists()
  assert.deepEqual([state(admin).baselined, requests()], [1, []])
  db().exec('DELETE FROM watchlist_items')
  await syncWatchlists()
  assert.deepEqual(requests(), [['movie', 77, 'boss', null, 0]])
  // a deleted account takes its links with it; the Request stays
  db().exec('DELETE FROM accounts WHERE id = 1')
  assert.deepEqual([db().prepare('SELECT count(*) AS n FROM watchlists WHERE account_id = 1').get()!.n, requests().length], [0, 1])
})

test('linking reads at once, but not within 5 minutes of the last round', async () => {
  Object.assign(shared(), { watchlistsRanAt: 0, watchlistsAt: Infinity })
  linkWatchlist(mum, 'trakt', 'one')
  assert.ok(shared().watchlistsAt <= Date.now())
  await syncWatchlists()
  linkWatchlist(mum, 'trakt', 'two')
  assert.equal(shared().watchlistsAt, shared().watchlistsRanAt + 5 * 60_000)
})

test('a password reset unlinks the account\'s watchlists', async () => {
  linkWatchlist(mum, 'trakt', 'mum')
  assert.equal(await resetPassword('boss', mum.id, 'a new long password'), undefined)
  assert.deepEqual(watchlistsOf(mum), [])
})
