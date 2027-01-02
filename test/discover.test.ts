import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import manifest from '../src/app/manifest.ts'
import { isPublicPath } from '../src/lib/auth/rules.ts'
import { db } from '../src/lib/db.ts'
import { byGenre, byStudio, collection, credits, details, genreTiles, hasKey, requestedWords, STUDIOS, tagged, trending } from '../src/lib/tmdb.ts'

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
  '/genre/tv/list': { genres: [{ id: 1, name: 'Drama' }, { id: 2, name: 'Crime' }, { id: 3, name: 'Kids' }] },
  '/discover/tv': { results: [{ id: 1, backdrop_path: '/b.jpg' }, { id: 2, backdrop_path: '/c.jpg' }] },
  '/discover/movie': { total_pages: 900, results: [] },
  '/movie/605': { belongs_to_collection: { id: 10, name: 'Saga' } },
  '/movie/606': { belongs_to_collection: null },
  '/collection/10': { name: 'Saga', parts: [{ id: 3, title: 'Not out', release_date: '' }, { id: 2, title: 'Second', release_date: '2003-05-15' }, { id: 1, title: 'First', release_date: '1999-03-30' }] },
  '/movie/607': {
    vote_average: 8.2, vote_count: 10, status: 'Released', release_date: '2019-04-24', revenue: 2000, budget: 0, original_language: 'en',
    production_countries: [{ name: 'United Kingdom' }], production_companies: [{ name: 'Studio A' }],
    release_dates: { results: [{ iso_3166_1: 'GB', release_dates: [{ type: 3, release_date: '2019-04-26T00:00:00.000Z' }, { type: 4, release_date: '2019-07-30T00:00:00.000Z' }] }] },
    'watch/providers': { results: { GB: { flatrate: [{ provider_name: 'Flix' }] } } },
    credits: { crew: [{ id: 8, name: 'Wren', job: 'Writer' }, { id: 9, name: 'Gaffer', job: 'Gaffer' }, { id: 7, name: 'Dee', job: 'Director' }] },
  },
  '/person/7': {
    name: 'Dee', biography: 'Born.\nLater.', known_for_department: 'Directing',
    combined_credits: {
      cast: [{ media_type: 'tv', id: 1, name: 'Show' }],
      crew: [{ media_type: 'movie', id: 1, title: 'First', vote_count: 5 }, { media_type: 'movie', id: 607, title: 'Film', vote_count: 9, job: 'Director' }, { media_type: 'movie', id: 607, title: 'Film', vote_count: 9, job: 'Writer' }],
    },
  },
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

test('an answer that is too old is given once more while TMDB is asked again, by one visitor only', async (t) => {
  const before = asked.length
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 16 * 60_000 })
  assert.equal((await trending('movie')).length, 2)
  await trending('movie')
  assert.equal(asked.length, before + 1)
})

test('a genre must be on the list, and pages stop at 50', async () => {
  const before = asked.length
  assert.equal(await byGenre('movie', 29, 1), undefined)
  assert.equal(asked.length, before + 1)
  assert.equal((await byGenre('movie', 28, 51))!.page, 1)
  assert.equal((await byGenre('movie', 28, 50))!.more, false)
  assert.equal((await byGenre('movie', 28, 2))!.more, true)
})

test('a studio must be on the list, and each genre gets a picture no other has', async () => {
  const before = asked.length
  assert.equal(await byStudio(999999, 1), undefined)
  assert.equal(asked.length, before)
  const [id, name] = STUDIOS[0]
  assert.deepEqual([(await byStudio(id, 2))!.name, asked.at(-1)!.searchParams.get('with_companies')], [name, String(id)])
  assert.deepEqual((await genreTiles('tv')).map((g) => g.picture), ['https://image.tmdb.org/t/p/w780/b.jpg', 'https://image.tmdb.org/t/p/w780/c.jpg', null])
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

test('a title says its crew and facts, and a person the titles they were part of', async () => {
  const film = (await details('movie', 607))!
  assert.deepEqual(film.crew, [{ id: 7, name: 'Dee', role: 'Director', photo: null }, { id: 8, name: 'Wren', role: 'Writer', photo: null }])
  assert.deepEqual(film.facts, [
    ['TMDB score', '82%'], ['Status', 'Released'], ['In cinemas', '26 April 2019'], ['Digital', '30 July 2019'], ['Revenue', 'US$2,000'],
    ['Original language', 'English'], ['Production country', 'United Kingdom'], ['Studio', 'Studio A'], ['Streaming on', 'Flix'],
  ])
  const dee = (await credits(7))!
  assert.deepEqual(dee.acted.map((t) => [t.mediaType, t.id]), [['tv', 55]])
  // twice in the crew of one film is one card, and the most voted comes first
  assert.deepEqual(dee.made.map((t) => [t.mediaType, t.id]), [['movie', 607], ['movie', 1]])
  assert.equal(dee.about, 'Born.')
  assert.equal(await credits(0), undefined)
})
