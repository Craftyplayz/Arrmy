import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { db } from '../src/lib/db.ts'
import { listProblems, openProblem, resolveProblem, setProblemStatus } from '../src/lib/problems.ts'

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
  assert.notEqual(openProblem('disk', 'full again', null).id, first.id)
})
