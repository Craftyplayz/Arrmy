import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import manifest from '../src/app/manifest.ts'
import { isPublicPath } from '../src/lib/auth/rules.ts'
import { db } from '../src/lib/db.ts'
import { byGenre, collection, details, hasKey, requestedWords, tagged, trending } from '../src/lib/tmdb.ts'

const dir = mkdtempSync(join(tmpdir(), 'arrmy-discover-'))
process.env.ARRMY_DB = join(dir, 'arrmy.db')
const real = globalThis.fetch
after(() => {
  globalThis.fetch = real
  db().close()
  rmSync(dir, { recursive: true })
})

const asked: URL[] = []
const answers: Record<string, unknown> = {
  '/trending/movie/week': { results: [{ id: 603, title: 'Film', release_date: '1999-03-30', poster_path: '/a.jpg' }, { id: 604, title: 'Other', poster_path: '//evil.net/x.jpg' }] },
  '/trending/tv/week': { results: [{ id: 1, name: 'Show', first_air_date: '2020-01-01' }, { id: 2, name: 'No TVDB id' }] },
  '/tv/1/external_ids': { tvdb_id: 55 },
  '/tv/2/external_ids': { tvdb_id: null },
  '/genre/movie/list': { genres: [{ id: 28, name: 'Action' }] },
  '/discover/movie': { total_pages: 900, results: [] },
  '/movie/605': { belongs_to_collection: { id: 10, name: 'Saga' } },
  '/movie/606': { belongs_to_collection: null },
  '/collection/10': { name: 'Saga', parts: [{ id: 3, title: 'Not out', release_date: '' }, { id: 2, title: 'Second', release_date: '2003-05-15' }, { id: 1, title: 'First', release_date: '1999-03-30' }] },
  '/find/55': { tv_results: [{ id: 1 }] },
  '/tv/1': {
    aggregate_credits: { cast: Array.from({ length: 20 }, (_, i) => ({ name: `P${i}`, roles: [{ character: 'Self' }] })) },
    videos: { results: [{ site: 'YouTube', type: 'Trailer', key: 'abcdef123' }] },
    recommendations: { results: [] },
  },
}
globalThis.fetch = (async (input: string) => {
  const url = new URL(input)
  asked.push(url)
  const answer = answers[url.pathname.slice(2)]
  return new Response(JSON.stringify(answer ?? {}), { status: answer ? 200 : 500 })
}) as typeof fetch

test('without a key Discover knows it has none', () => {
  delete process.env.TMDB_API_KEY
  assert.equal(hasKey(), false)
  process.env.TMDB_API_KEY = 'k3y'
  assert.equal(hasKey(), true)
})

test('answers are cached, only TMDB is asked, and a failure is not kept or says the key', async () => {
  await trending('movie')
  const films = await trending('movie')
  assert.equal(asked.length, 1)
  assert.equal(asked[0].host, 'api.themoviedb.org')
  assert.equal(asked[0].searchParams.get('api_key'), 'k3y')
  assert.deepEqual(films.map((f) => f.poster), ['https://image.tmdb.org/t/p/w342/a.jpg', null])
  for (let i = 0; i < 2; i++) await assert.rejects(details('movie', 9), (e: Error) => !e.message.includes('k3y'))
  assert.equal(asked.length, 3)
})

test('a genre must be on the list, and pages stop at 50', async () => {
  const before = asked.length
  assert.equal(await byGenre('movie', 29, 1), undefined)
  assert.equal(asked.length, before + 1)
  assert.equal((await byGenre('movie', 28, 51))!.page, 1)
  assert.equal((await byGenre('movie', 28, 50))!.more, false)
  assert.equal((await byGenre('movie', 28, 2))!.more, true)
})

test('a bad id asks nothing', async () => {
  const before = asked.length
  for (const id of [0, -1, 1.5, NaN]) assert.equal(await details('movie', id), undefined)
  assert.equal(asked.length, before)
})

test('shows go by their TVDB id, and requested titles are tagged', async () => {
  assert.deepEqual((await trending('tv')).map((s) => s.id), [55])
  db().prepare(`INSERT INTO requests (media_type, external_id, title, requested_by, requested_at, asked_at, available_at)
    VALUES ('movie', 603, 'Film', 'mum', 1, 1, 1)`).run()
  const [film, other] = tagged(await trending('movie'))
  assert.deepEqual(film.request, { id: 1, status: 'available', percent: null })
  assert.equal(other.request, null)
  // the same number as a show is another title
  assert.equal(tagged([{ ...film, mediaType: 'tv' }])[0].request, null)
  const show = await details('tv', 55)
  assert.equal(show!.cast.length, 12)
  assert.deepEqual([show!.cast[0].role, show!.trailer], ['Self', 'https://www.youtube.com/watch?v=abcdef123'])
})

test('a movie says its collection, whose films come oldest first, the unreleased last', async () => {
  assert.equal((await details('movie', 605))!.collection, 10)
  assert.equal((await details('movie', 606))!.collection, null)
  const saga = (await collection(10))!
  assert.equal(saga.name, 'Saga')
  assert.deepEqual(saga.films.map((f) => [f.mediaType, f.id, f.year]), [['movie', 1, 1999], ['movie', 2, 2003], ['movie', 3, null]])
  assert.equal(await collection(0), undefined)
})

test('the answer counts what was requested and what was not', () => {
  assert.equal(requestedWords(1, 0), 'Requested 1 film.')
  assert.equal(requestedWords(2, 1), 'Requested 2 films. 1 could not be requested.')
})

test('the manifest and every icon open without signing in', () => {
  const icons = manifest().icons!.map((i) => i.src)
  for (const path of ['/manifest.webmanifest', '/icon.png', '/apple-icon.png', ...icons]) assert.equal(isPublicPath(path), true, path)
  for (const src of icons) assert.ok(existsSync(join('public', src)), src)
})
