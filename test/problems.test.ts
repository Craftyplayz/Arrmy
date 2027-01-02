import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { db } from '../src/lib/db.ts'
import { addDiskSamples, addStep, diskSamples, endRun, markSolved, solvedRuns, startRun } from '../src/lib/doctarr/store.ts'
import { listProblems, openProblem, problemById, resolvedProblems, resolveProblem, setProblemStatus } from '../src/lib/problems.ts'

const dir = mkdtempSync(join(tmpdir(), 'arrmy-'))
process.env.ARRMY_DB = join(dir, 'arrmy.db')
after(() => {
  db().close()
  rmSync(dir, { recursive: true })
})

test('one open Problem per kind and Request; a resolved one can come back as a new one', () => {
  const first = openProblem('disk', 'Disk is nearly full', { free: 3 })
  assert.equal(openProblem('disk', 'again', null).id, first.id)
  assert.deepEqual([first.requestId, first.detail, first.status], [null, { free: 3 }, 'open'])
  setProblemStatus(first.id, 'doctarr')
  assert.equal(openProblem('disk', 'again', null).status, 'doctarr')
  assert.notEqual(openProblem('vpn', 'VPN is down', null).id, first.id)
  resolveProblem(first.id, 'Freed some space')
  setProblemStatus(first.id, 'open')
  assert.deepEqual(listProblems().map((p) => p.kind), ['vpn'])
  assert.equal(listProblems(true).find((p) => p.id === first.id)?.resolution, 'Freed some space')
  assert.deepEqual([problemById(first.id), problemById(999), resolvedProblems(5)], [listProblems(true).find((p) => p.id === first.id), undefined, [problemById(first.id)]])
  assert.notEqual(openProblem('disk', 'full again', null).id, first.id)
})

test('the runs that solved a Problem of the same kind are found, and a disk has one reading a day', () => {
  const run = (kind: string, solved: boolean) => {
    const problem = openProblem(kind, kind, null)
    const id = startRun(problem.id, 'investigation', 'haiku')
    addStep(id, { kind: 'fix', command: `fix restart ${kind}`, ok: true, result: '' })
    endRun(id, { sessionId: null, answer: 'done', error: null })
    markSolved(id, solved)
    resolveProblem(problem.id, 'It works again')
    return problem.id
  }
  const first = run('app:bazarr', true)
  run('app:bazarr', false)
  run('app:radarr', true)
  const again = run('app:bazarr', true)
  assert.deepEqual(solvedRuns('app:bazarr', again).map((r) => [r.problemId, r.steps[0]!.command]), [[first, 'fix restart app:bazarr']])
  assert.equal(solvedRuns('app:bazarr', 0).length, 2)

  const noon = Date.parse('2027-01-10T12:00:00Z'), DAY = 86_400_000
  addDiskSamples([{ name: 'data', free: 500 }], noon - 61 * DAY)
  addDiskSamples([{ name: 'data', free: 100 }, { name: 'config', free: 7 }], noon)
  addDiskSamples([{ name: 'data', free: 90 }], noon + 60_000)
  assert.deepEqual(diskSamples('data').map((s) => [s.day, s.free]), [['2027-01-10', 100]], 'the first of the day stays, and 60 days are kept')
})
