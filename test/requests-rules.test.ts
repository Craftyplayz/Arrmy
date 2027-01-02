import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  backoff, backoffRanOut, commonestReasons, couldGo, deadReason, type DownloadFacts, finishedNewest, importStep, indexerResults, type Item, leftText, listedSince, markTried, percentOf, secondsLeft, phaseOf, pickRelease, type Release,
  ranked, SEARCH_BACKOFF, statusOf, stepsFor, stuckReason, type Torrent, unreleasedNote, limitReached, queuedNote, watch,
} from '../src/lib/requests/rules.ts'

const MIN = 60_000
const release = (over: Partial<Release>): Release => ({
  guid: 'g', indexerId: 1, title: 'A', indexer: 'I', size: 1, quality: 'WEBDL-1080p', languages: ['English'], seeders: 5, peers: 1,
  protocol: 'torrent', infoHash: null, items: [1], acceptable: true, reasons: [], ...over,
})
const torrent = (over: Partial<Torrent>): Torrent => ({
  hash: 'aa', state: 'stalledDL', category: 'movies', progress: 0.4, downloaded: 400, size: 1000, dlspeed: 0, num_seeds: 0, num_leechs: 0, has_metadata: true, ...over,
})
const download = (over: Partial<DownloadFacts>): DownloadFacts => ({
  state: 'active', size: 100, progress: 0.5, has_metadata: 1, torrent_state: 'downloading', idle_ms: 0, moved_at: 0, seeders: 3, finished_at: null,
  grabbed_at: 0, protocol: 'torrent', ...over,
})

test('search results of every source as one list: the closest title first, then its place in its own source, what was not typed last', () => {
  const movies = [{ title: 'Avengers: Doomsday' }, { title: 'The Avengers' }, { title: 'Avengers: Endgame' }]
  const books = [{ title: 'Avenging angel' }, { title: 'Carrie', author: 'Stephen King' }]
  const music = [{ title: 'Avengers' }]
  assert.deepEqual(ranked('avengers', [movies, books, music]).map((t) => t.title), ['Avengers', 'The Avengers', 'Avengers: Doomsday', 'Avengers: Endgame', 'Avenging angel', 'Carrie'])
  assert.deepEqual(ranked('king steph', [movies, books])[0], books[1])
  // a well-known title passes a closer one nobody knows
  assert.deepEqual(ranked('avengers', [[{ title: 'The Avengers', popularity: 2 }, { title: 'Avengers: Endgame', popularity: 300 }]])[0]!.title, 'Avengers: Endgame')
  // nothing typed is in any title: the sources in turn, as each gave them
  assert.deepEqual(ranked('lotr', [movies, books]).map((t) => t.title), ['Avengers: Doomsday', 'Avenging angel', 'The Avengers', 'Carrie', 'Avengers: Endgame'])
})

test("the app's first acceptable release that brings what is needed", () => {
  const pack = release({ guid: 'pack', items: [1, 2, 3] })
  const list = [release({ guid: 'no', acceptable: false, items: [1, 2, 3] }), release({ guid: 'e2', items: [2] }), pack, release({ guid: 'e1', items: [1] })]
  assert.equal(pickRelease(list, new Set([1, 2, 3]), new Set())?.guid, 'e2')
  // after e2, the pack would bring it twice
  assert.equal(pickRelease(list, new Set([1, 3]), new Set([2]))?.guid, 'e1')
  assert.equal(pickRelease(list, new Set([9]), new Set()), undefined)
})

test('a release that was tried is turned down by guid, hash, or name and indexer', () => {
  const tried = { state: 'dead', guid: 'g1', hash: 'AB', title: 'T', indexer: 'I', reason: 'It never started', ended_at: 0 }
  const check = (over: Partial<Release>, t = tried, now = 0) => markTried([release(over)], [t], now)[0]
  assert.deepEqual(check({ guid: 'g1' }).reasons, ['Tried already: It never started'])
  assert.equal(check({ infoHash: 'ab' }).acceptable, false)
  assert.equal(check({ title: 'T' }).acceptable, false)
  assert.equal(check({ title: 'T', indexer: 'other' }).acceptable, true)
  // one that could not be fetched gets another chance after a day
  const refused = { ...tried, state: 'refused' }
  assert.equal(check({ guid: 'g1' }, refused, 23 * 60 * MIN).acceptable, false)
  assert.equal(check({ guid: 'g1' }, refused, 24 * 60 * MIN).acceptable, true)
  assert.equal(commonestReasons([release({ reasons: ['x'] }), release({ reasons: ['y', 'x'] }), release({ reasons: ['y'] })]), 'y (2); x (1)')
})

test('dead: no file list after 5 minutes, or no progress for 15', () => {
  const meta = torrent({ state: 'metaDL', has_metadata: false, progress: 0 })
  assert.equal(deadReason(meta, 'movies', 5 * MIN - 1000), undefined)
  assert.match(deadReason(meta, 'movies', 5 * MIN)!, /never started/)
  assert.equal(deadReason(torrent({}), 'movies', 15 * MIN - 1000), undefined)
  assert.match(deadReason(torrent({}), 'movies', 15 * MIN)!, /stopped at 40%/)
  for (const over of [{ state: 'stoppedDL' }, { state: 'queuedDL' }, { state: 'checkingDL' }, { category: 'other' }, { state: 'stalledUP', progress: 1 }]) {
    assert.equal(deadReason(torrent(over), 'movies', 99 * MIN), undefined, JSON.stringify(over))
  }
})

test('the clock: progress resets it, and only time that was watched, connected and trying counts', () => {
  const before = { seen_at: 0, has_metadata: 1, bytes: 400, idle_ms: 14 * MIN }
  const at = (over: Partial<Torrent>, connected = true, now = 5000) => watch(before, torrent(over), 'movies', connected, now)
  assert.deepEqual(at({}), { idleMs: 14 * MIN + 5000, moved: false })
  assert.deepEqual(at({ downloaded: 401 }), { idleMs: 0, moved: true })
  assert.equal(at({}, false).idleMs, 14 * MIN, 'qBittorrent has no connection')
  assert.equal(at({ state: 'stoppedDL' }).idleMs, 14 * MIN, 'paused')
  assert.deepEqual(watch(before, torrent({ num_seeds: 0, num_leechs: 0 }), 'movies', true, 5000, true), { idleMs: 0, moved: false }, 'the others use up the download limit: it waits its turn, even with nobody connected')
  assert.deepEqual([{ dl_info_speed: 1700, dl_rate_limit: 2000 }, { dl_info_speed: 1500, dl_rate_limit: 2000 }, { dl_info_speed: 9e9, dl_rate_limit: 0 }, {}].map(limitReached), [true, false, false, false])
  assert.equal(at({}, true, 60 * MIN).idleMs, 15 * MIN, 'Arrmy was down for an hour: one minute at most')
  assert.equal(watch({ ...before, seen_at: null, idle_ms: 0 }, torrent({}), 'movies', true, 9e9).idleMs, 0, 'first reading')
  assert.equal(watch({ ...before, has_metadata: 0 }, torrent({}), 'movies', true, 5000).moved, true, 'the file list arrived')
})

test('what a Request still needs', () => {
  const item = (over: Partial<Item>): Item => ({ id: 1, season: 1, number: 1, aired: true, airsOn: '2026-01-01', hasFile: false, fileId: null, ...over })
  const phase = (items: Item[], covered: number[] = []) => phaseOf(items, new Set(covered))
  const later = item({ id: 3, aired: false, airsOn: '2027-05-01T00:00:00Z' })
  assert.deepEqual(phase([later, item({ id: 4, aired: false, airsOn: '2027-04-01T00:00:00Z' })]), { phase: 'unreleased', uncovered: [], releasesOn: '2027-04-01T00:00:00Z' })
  assert.equal(phase([]).phase, 'unreleased')
  assert.equal(phase([item({ hasFile: true }), later]).phase, 'imported', 'every aired episode is in')
  assert.deepEqual(phase([item({}), item({ id: 2 }), later], [1]).uncovered.map((i) => i.id), [2])
  assert.equal(phase([item({}), item({ id: 2 })], [1, 2]).phase, 'covered')
  const special = item({ id: 5, season: 0 }), done = item({ hasFile: true })
  assert.equal(phaseOf([done, special], new Set()).phase, 'missing', 'specials are searched first')
  assert.deepEqual(phaseOf([done, special], new Set(), 1), { phase: 'imported', uncovered: [special], releasesOn: null })
  assert.equal(phaseOf([done, special], new Set([5]), 1).phase, 'covered', 'one is downloading')
  assert.equal(phaseOf([item({}), special], new Set(), 1).phase, 'missing', 'an episode is still missing')
  assert.equal(phaseOf([special], new Set(), 1).phase, 'missing', 'only specials were asked for')
  // the Admin picked a release early
  assert.equal(phase([later], [3]).phase, 'covered')
})

test('status and percent, by size over all torrents', () => {
  assert.equal(statusOf(null, []), 'requested')
  assert.equal(statusOf(null, [download({ state: 'dead' })]), 'requested')
  assert.equal(statusOf(null, [download({})]), 'downloading')
  assert.equal(statusOf(1, [download({})]), 'available')
  assert.equal(percentOf([download({ size: 300, progress: 1 }), download({ size: 100, progress: 0 }), download({ state: 'dead', size: 9999 })], 0), 75)
  assert.equal(percentOf([download({ state: 'imported', size: 100 }), download({ size: 100, progress: 0 })], 0), 50)
  assert.equal(percentOf([download({ state: 'imported', size: 100, grabbed_at: 1 }), download({ size: 100, progress: 0, grabbed_at: 9 })], 5), 0, 'imported before seasons were added')
  assert.equal(percentOf([download({ state: 'imported' })], 0), null)
})

test('the time left is the longest of the downloads under way, and unknown when one has no estimate', () => {
  assert.equal(secondsLeft([download({ eta: 600 }), download({ eta: 1500 }), download({ state: 'dead', eta: 9 }), download({ state: 'imported' })]), 1500)
  assert.equal(secondsLeft([download({ eta: 600 }), download({ eta: 100, finished_at: 5 })]), 600)
  for (const none of [undefined, null, 8_640_000, -1]) assert.equal(secondsLeft([download({ eta: 600 }), download({ eta: none })]), null)
  assert.equal(secondsLeft([download({ state: 'imported' })]), null)
  assert.deepEqual([null, 20, 1500, 5400, 7000, 36 * 3600, 4 * 86400].map(leftText),
    [null, 'About a minute left', 'About 25 minutes left', 'About 2 hours left', 'About 2 hours left', 'About 2 days left', 'About 4 days left'])
})

test('backoff and import retries', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 50].map((n) => backoff(SEARCH_BACKOFF, n) / MIN), [15, 15, 60, 360, 1440, 1440])
  assert.deepEqual([1, 4, 5, 6].map(backoffRanOut), [false, false, true, true], 'the search after the 24 hours is the fifth')
  const d = { finished_at: 0, import_tries: 0, import_tried_at: null }
  assert.equal(importStep({ ...d, finished_at: null }, true, 99 * MIN), 'wait')
  assert.equal(importStep(d, false, 9 * MIN), 'wait')
  assert.equal(importStep(d, true, 0), 'retry', 'the app says it cannot')
  assert.equal(importStep(d, false, 10 * MIN), 'retry')
  assert.equal(importStep({ ...d, import_tries: 1, import_tried_at: 0 }, true, 9 * MIN), 'wait')
  assert.equal(importStep({ ...d, import_tries: 3, import_tried_at: 0 }, true, 10 * MIN), 'give up')
})

test('the reasons on the Stuck list', () => {
  const r = { available_at: null, phase: 'missing', releases_on: null, searched_at: null, empty_searches: 0, failed_searches: 0, next_search_at: 0, search_note: null }
  const now = 60 * MIN
  const say = (over: object, downloads: DownloadFacts[] = [], problem?: { summary: string; status: string }, detailed = true) =>
    stuckReason({ ...r, ...over }, downloads, problem, now, detailed)
  assert.equal(say({}), 'Searching')
  const unreleased = { available_at: null, phase: 'unreleased', releases_on: '2027-04-01T00:00:00Z' }
  assert.equal(say(unreleased), null, 'waiting for a release date is not Stuck')
  assert.equal(unreleasedNote(unreleased), 'Not released yet, expected 2027-04-01')
  assert.equal(unreleasedNote({ ...unreleased, phase: 'missing' }), null)
  const empty = { empty_searches: 1, searched_at: 0, next_search_at: now + 1, search_note: 'Not English (3)' }
  assert.equal(say(empty), 'Nothing acceptable found, last searched 1 hour ago: Not English (3)')
  assert.equal(say(empty, [], undefined, false), 'Nothing acceptable found, last searched 1 hour ago')
  assert.equal(say({ ...empty, releases_on: '2027-04-01T00:00:00Z' }, [], undefined, false), 'Still in cinemas, no good copy yet, last searched 1 hour ago')
  assert.equal(say({}, [download({ has_metadata: 0 })]), null, 'still inside the 5 minutes for a file list')
  assert.equal(say({}, [download({ has_metadata: 0, idle_ms: 5 * MIN })]), 'Fetching file list')
  const stalled = download({ idle_ms: 12 * MIN, progress: 0.4, moved_at: 48 * MIN })
  assert.equal(say({}, [stalled]), 'Stalled at 40%, last moved 12 minutes ago, 3 seeders')
  assert.equal(say({}, [stalled, download({})]), null, 'something moves')
  const queued = download({ torrent_state: 'queuedDL', idle_ms: 99 * MIN })
  assert.equal(say({}, [queued]), null, 'waiting in qBittorrent\'s queue is not Stuck')
  assert.equal(queuedNote([queued]), 'Waiting its turn to download.')
  assert.equal(queuedNote([queued, download({})]), null, 'one of them downloads')
  assert.equal(queuedNote([]), null)
  assert.equal(say({}, [download({ finished_at: 1 })]), 'Waiting to import')
  const problem = { summary: 'Nothing worked', status: 'open' }
  assert.equal(say({}, [], problem), 'The Doctarr is working on it: Nothing worked')
  assert.equal(say({}, [], { ...problem, status: 'needs-admin' }, false), 'Needs the Admin')
  assert.equal(say({ available_at: 1 }, [stalled], problem), null)
})

test('a Requester sees steps and times, and nothing else', () => {
  const step = { id: 1, kind: 'grab', label: 'Release picked', startedAt: 'a', endedAt: 'b', durationMs: 1, detail: { release: 'Secret.Name.1080p' }, extra: 'Secret' }
  assert.deepEqual(stepsFor([step], 'requester'), [{ id: 1, kind: 'grab', label: 'Release picked', startedAt: 'a', endedAt: 'b', durationMs: 1 }])
  assert.equal(stepsFor([step], 'admin')[0].detail?.release, 'Secret.Name.1080p')
})

test('could go: not played for 180 days, counted from Available when never played, largest first', () => {
  const DAY = 86_400_000, now = 1000 * DAY
  const t = (name: string, availableDays: number | null, playedDays: number | null, bytes = 1) =>
    ({ name, availableAt: availableDays === null ? null : now - availableDays * DAY, lastWatched: playedDays === null ? null : now - playedDays * DAY, bytes })
  const names = couldGo([
    t('never played, old', 180, null, 5), t('never played, new', 179, null), t('played lately', 400, 179), t('played long ago', 400, 180, 9),
    t('not Available', null, null), t('no files', 400, null, 0),
  ], now).map((x) => x.name)
  assert.deepEqual(names, ['played long ago', 'never played, old'])
})

test('could go: a Keep counts as a play, and a title is listed from 90 days Available and 180 idle', () => {
  const DAY = 86_400_000, now = 1000 * DAY, t = { availableAt: now - 400 * DAY, lastWatched: now - 300 * DAY, bytes: 1 }
  assert.equal(couldGo([{ ...t, keptAt: now - 179 * DAY }], now).length, 0)
  assert.equal(couldGo([{ ...t, keptAt: now - 180 * DAY }], now).length, 1)
  assert.equal(listedSince(t), now - 120 * DAY)
  assert.equal(listedSince({ availableAt: now - 10 * DAY, lastWatched: null }), now + 170 * DAY)
})

test('indexer results count what says something about the release, and flag 10 grabs with under 1 in 5 finished', () => {
  const d = (indexer: string | null, state: string, reason: string | null = null, forced = 0) => ({ indexer, state, reason, forced })
  const results = indexerResults([
    ...Array.from({ length: 9 }, () => d('Bad', 'dead', 'It never started: no file list after 5 minutes')), d('Bad', 'imported'),
    d('Good', 'imported'), d('Good', 'dead', 'It stopped at 40%: no progress for 15 minutes'), d('Good', 'dead', 'The app reports that it failed'),
    d('Good', 'dead', 'The Admin asked for another release', 1), d('Good', 'dead', 'It could not be imported: no video'), d('Good', 'dead', 'It was removed outside Arrmy'),
    d('Good', 'active'), d(null, 'imported'),
  ])
  assert.deepEqual(results, [{ indexer: 'Bad', grabbed: 10, finished: 1, poor: true }, { indexer: 'Good', grabbed: 3, finished: 1, poor: false }])
})

test('a season is finished once its last listed episode has aired and was watched to the end', () => {
  const now = Date.parse('2027-01-01'), out = '2026-01-01T00:00:00Z', later = '2027-06-01T00:00:00Z'
  const ep = (seasonNumber: number, episodeNumber: number, airDateUtc?: string) => ({ seasonNumber, episodeNumber, airDateUtc })
  const seen = (season: number, episode: number, complete = 1) => ({ season, episode, complete })
  const done = [ep(1, 2, out), ep(1, 1, out), ep(0, 9, out)]
  assert.equal(finishedNewest([seen(1, 2)], [0, 1], done, now), true)
  assert.equal(finishedNewest([seen(1, 1), seen(1, 2, 0)], [1], done, now), false)
  assert.equal(finishedNewest([], [1], done, now), false)
  // specials: never the newest season, and alone they are nothing to finish
  assert.equal(finishedNewest([seen(0, 9)], [0], done, now), false)
  // still airing, or the last episode has no date yet
  for (const last of [ep(1, 3, later), ep(1, 3)]) assert.equal(finishedNewest([seen(1, 2)], [1], [...done, last], now), false)
  // the newest requested season is only announced, or not listed at all: the one before does not stand in
  for (const episodes of [[...done, ep(2, 1, later)], done]) assert.equal(finishedNewest([seen(1, 2)], [1, 2], episodes, now), false)
  // an older season is not the newest
  assert.equal(finishedNewest([seen(1, 2)], [1, 2], [...done, ep(2, 1, out)], now), false)
})
