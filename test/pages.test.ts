import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { requestList } from '../src/app/requests/list.ts'
import { duration, logText, positiveId, requestFor, requestInput, safeRequest, seasonChoices, size, STUCK_FOR_REQUESTER, tracker } from '../src/app/requests/view.ts'
import { db } from '../src/lib/db.ts'
import { openProblem } from '../src/lib/problems.ts'
import { getRequest, listRequests, requestLog } from '../src/lib/requests/index.ts'
import { logMoment } from '../src/lib/requests/store.ts'

const dir = mkdtempSync(join(tmpdir(), 'arrmy-pages-'))
process.env.ARRMY_DB = join(dir, 'arrmy.db')
after(() => {
  db().close()
  rmSync(dir, { recursive: true })
})

test('a Requester gets no release name, indexer, file name or error text', () => {
  const secrets = ['Film.2020.1080p-GRP', 'SecretIndexer', '/data/media/movies/film.mkv', 'ECONNREFUSED boom']
  const [release, indexer, file, error] = secrets
  db().prepare(`INSERT INTO requests (media_type, external_id, title, requested_by, requested_at, asked_at, failed_searches, search_note)
    VALUES ('movie', 603, 'Film', 'mum', 1, 1, 1, ?)`).run(error)
  db().prepare(`INSERT INTO downloads (request_id, state, title, indexer, items, grabbed_at, reason) VALUES (1, 'dead', ?, ?, '[7]', 1, ?)`)
    .run(release, indexer, error)
  logMoment(1, 'search', 'Searching for a release', {
    failed: error, releases: [{ name: release, indexer, size: 1, quality: 'WEBDL-1080p', languages: [], seeders: 1, turnedDown: [error] }],
  })
  logMoment(1, 'import', 'Filing it in the library', { files: [{ file }] })
  openProblem('out-of-releases', `${error} ${release}`, { indexer }, 1)

  const viewer = { id: 2, username: 'mum', role: 'requester' } as const
  const shown = JSON.stringify([listRequests().map(safeRequest), safeRequest(getRequest(1)!), requestLog(1, viewer), requestList(viewer), requestList(viewer, 1)])
  assert.deepEqual([requestList(viewer, 1), requestList(viewer, 99)], [requestList(viewer), []])
  assert.deepEqual(requestList(viewer)[0].steps.map((s) => Object.keys(s)), [['kind', 'startedAt'], ['kind', 'startedAt']])
  for (const secret of secrets) assert.ok(!shown.includes(secret), secret)
  assert.ok(!('releaseName' in safeRequest({ ...getRequest(1)!, releaseName: release } as never)))

  const whole = logText(getRequest(1)!, requestLog(1, { id: 1, username: 'boss', role: 'admin' }))
  for (const secret of secrets) assert.ok(whole.includes(secret), secret)
})

test('only seasons nobody asked for can be added, and specials start unticked', () => {
  assert.deepEqual(seasonChoices([0, 1, 2], null).open, [{ season: 0, ticked: false }, { season: 1, ticked: true }, { season: 2, ticked: true }])
  assert.deepEqual(seasonChoices([1, 2], [1]), { requested: [1], open: [{ season: 2, ticked: true }] })
})

test('the request form takes only plain ids, known Media Types and whole seasons', () => {
  const form = (entries: [string, string][]) => entries.reduce((f, [k, v]) => (f.append(k, v), f), new FormData())
  assert.deepEqual(requestInput(form([['mediaType', 'movie'], ['id', '603']])), { mediaType: 'movie', tmdbId: 603 })
  assert.deepEqual(requestInput(form([['mediaType', 'tv'], ['id', '5'], ['season', '1'], ['season', '2']])), { mediaType: 'tv', tvdbId: 5, seasons: [1, 2] })
  assert.deepEqual(requestInput(form([['mediaType', 'tv'], ['id', '5'], ['season', '1'], ['follow', 'yes']])), { mediaType: 'tv', tvdbId: 5, seasons: [1], follow: true })
  assert.equal(requestInput(form([['mediaType', 'book'], ['id', '1']])), null)
  assert.equal(requestInput(form([['mediaType', 'tv'], ['id', '1'], ['season', '1.5']])), null)
  for (const bad of ['0', '-1', '1e3', ' 1', '', '99999999999999999999', null]) assert.equal(positiveId(bad), null)
})

test('durations and sizes', () => {
  assert.equal(duration(200), 'under 1 s')
  assert.equal(duration(65_000), '1 min 5 s')
  assert.equal(duration(90_000_000), '1 d 1 h')
  assert.equal(size(0), '0 B')
  assert.equal(size(2_500_000_000), '2.5 GB')
})

test('a Requester is told a Request is Stuck, and only the Admin why', () => {
  const stuck = { ...getRequest(1)!, stuckReason: 'ECONNREFUSED boom' }
  assert.equal(safeRequest(stuck).stuckReason, STUCK_FOR_REQUESTER)
  assert.equal(requestFor(false)(stuck).stuckReason, STUCK_FOR_REQUESTER)
  assert.equal(requestFor(true)(stuck).stuckReason, 'ECONNREFUSED boom')
  assert.equal(safeRequest({ ...stuck, stuckReason: null }).stuckReason, null)
})

test('the four stages follow the Request and its steps', () => {
  const r = { status: 'requested', percent: null, requestedAt: 'a', availableAt: null } as const
  const states = (stages: ReturnType<typeof tracker>) => stages.map((s) => s.state).join(' ')
  assert.equal(states(tracker(r, [{ kind: 'requested', startedAt: 'a' }, { kind: 'search', startedAt: 'b' }])), 'current later later later')
  assert.equal(states(tracker(r, [{ kind: 'grab', startedAt: 'c' }])), 'done current later later')
  const downloading = tracker({ ...r, status: 'downloading', percent: 43 }, [{ kind: 'grab', startedAt: 'c' }, { kind: 'download', startedAt: 'd' }, { kind: 'grab', startedAt: 'e' }])
  assert.equal(states(downloading), 'done done current later')
  assert.deepEqual([downloading[1].at, downloading[2].percent, downloading[3].at], ['c', 43, null])
  // imported and waiting for Plex: no longer downloading, not yet Available
  assert.equal(states(tracker(r, [{ kind: 'download', startedAt: 'd' }, { kind: 'import', startedAt: 'f' }])), 'done done current later')
  assert.equal(states(tracker({ ...r, status: 'available', availableAt: 'g' }, [])), 'done done done done')
})
