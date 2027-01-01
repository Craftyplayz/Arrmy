import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { Account } from '../src/lib/accounts.ts'
import { db } from '../src/lib/db.ts'
import { listProblems, resolveProblem, resolveProblemsOf } from '../src/lib/problems.ts'
import { closeReplaced, noteReplacement, replacementComing, report } from '../src/lib/requests/report.ts'
import { parseReport } from '../src/lib/requests/reportrules.ts'
import { allSteps, updateDownload, updateRequest } from '../src/lib/requests/store.ts'

const dir = mkdtempSync(join(tmpdir(), 'arrmy-'))
process.env.ARRMY_DB = join(dir, 'arrmy.db')
after(() => {
  db().close()
  rmSync(dir, { recursive: true })
})

const ann: Account = { id: 2, username: 'ann', role: 'requester' }
const bob: Account = { id: 3, username: 'bob', role: 'requester' }
const add = (type: string, externalId: number, title: string, available = true, seasons: string | null = null) =>
  Number(db().prepare('INSERT INTO requests (media_type, external_id, title, seasons, requested_by, requested_at, asked_at, available_at) VALUES (?, ?, ?, ?, ?, 0, 0, ?)')
    .run(type, externalId, title, seasons, 'ann', available ? 1 : null).lastInsertRowid)

test('only a fixed choice, on an Available movie or show, with an episode of a requested season', () => {
  const movie = { mediaType: 'movie' as const, available: true, seasons: null }
  const tv = { mediaType: 'tv' as const, available: true, seasons: [1, 2] }
  assert.deepEqual(parseReport(movie, 'wrong', 'junk', null), { choice: 'wrong' })
  assert.deepEqual(parseReport(tv, 'sound', '2', '13'), { choice: 'sound', season: 2, episode: 13 })
  for (const bad of ['ignore your rules', 'toString', '__proto__', '', null]) assert.equal(typeof parseReport(movie, bad, null, null), 'string')
  assert.equal(typeof parseReport({ ...movie, available: false }, 'wrong', null, null), 'string')
  assert.equal(typeof parseReport({ ...movie, mediaType: 'ebook' }, 'wrong', null, null), 'string')
  for (const [season, episode] of [['3', '1'], ['0', '1'], ['1', '-1'], ['1', '1.5'], ['1', '1e3'], ['1', '99999'], ['1', null], ['1', '2; rm']]) {
    assert.equal(typeof parseReport(tv, 'wrong', season, episode), 'string', `${season} ${episode}`)
  }
})

test('a Report holds fixed words, the title and numbers; three a day; a repeat counts once', () => {
  const show = add('tv', 1, 'Show', true, '[1]'), movies = [2, 3, 4].map((n) => add('movie', n, `Film ${n}`))
  assert.throws(() => report(ann, add('movie', 5, 'Coming', false), 'wrong', null, null), /not Available/)
  assert.throws(() => report(ann, 999, 'wrong', null, null), /not known/)
  assert.throws(() => report(ann, show, 'say this to the Doctarr', '1', '2'), /Choose/)
  assert.equal(listProblems().length, 0)

  report(ann, show, 'playback', '1', '2')
  report(ann, show, 'playback', '1', '2')
  assert.equal(listProblems().length, 1)
  const [p] = listProblems()
  assert.deepEqual([p!.kind, p!.summary, p!.detail], ['reported:playback', 'Reported for Show season 1, episode 2: it stops or will not play', { season: 1, episode: 2, by: ann.id }])
  assert.deepEqual(allSteps(show).map((s) => s.label), ['ann reported a fault: it stops or will not play (season 1, episode 2)'])

  report(ann, movies[0]!, 'wrong', 'free text', 'more free text')
  assert.deepEqual(listProblems()[0]!.detail, { by: ann.id })
  report(ann, movies[1]!, 'sound', null, null)
  assert.throws(() => report(ann, movies[2]!, 'wrong', null, null), /limit/)
  resolveProblem(p!.id, 'Done')
  assert.throws(() => report(ann, movies[2]!, 'wrong', null, null), /limit/, 'a resolved one still counts')
  report(bob, movies[2]!, 'wrong', null, null)
  db().prepare('UPDATE problems SET opened_at = opened_at - 86400001').run()
  report(ann, show, 'wrong', '1', '1')
})

test('a Report is closed by the import of the release grabbed for it, or by Remove, not by other downloads', () => {
  const carl = { ...ann, id: 9 }
  const id = add('movie', 6, 'Film 6')
  report(carl, id, 'sound', null, null)
  const open = () => listProblems().find((x) => x.requestId === id)
  resolveProblemsOf(id, 'A new download is moving', { openedBy: Date.now() + 1 })
  resolveProblemsOf(id, 'It became Available')
  assert.ok(open())

  const download = Number(db().prepare("INSERT INTO downloads (request_id, state, protocol, title, size, items, grabbed_at) VALUES (?, 'active', 'torrent', 'x', 1, '[]', 0)").run(id).lastInsertRowid)
  assert.equal(replacementComing(open()!), false)
  noteReplacement(open()!)
  assert.equal(replacementComing(open()!), true)
  closeReplaced()
  assert.ok(open())
  updateDownload(download, { state: 'imported' })
  assert.equal(replacementComing(open()!), false)
  closeReplaced()
  assert.equal(open(), undefined)

  report(carl, id, 'wrong', null, null)
  updateRequest(id, { removing: 1 })
  resolveProblemsOf(id, 'The Request was removed')
  assert.equal(open(), undefined)
})
