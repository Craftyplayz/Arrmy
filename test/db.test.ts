import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { db, migrate } from '../src/lib/db.ts'

test('db() creates the folder and runs the real migrations', () => {
  const dir = mkdtempSync(join(tmpdir(), 'arrmy-'))
  process.env.ARRMY_DB = join(dir, 'new', 'arrmy.db')
  db().prepare('INSERT INTO settings VALUES (?, ?)').run('a', 'b')
  assert.equal(db(), db())
  assert.deepEqual(db().prepare('SELECT name FROM migrations').all().map((r) => r.name), readdirSync('src/db/migrations').sort())
  db().close()
  rmSync(dir, { recursive: true })
})

test('migrations run in order, once, and a failing one leaves nothing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'arrmy-'))
  writeFileSync(join(dir, '002-b.sql'), 'INSERT INTO t VALUES (2);')
  writeFileSync(join(dir, '001-a.sql'), 'CREATE TABLE t (n); INSERT INTO t VALUES (1);')
  const database = new DatabaseSync(':memory:')
  const rows = () => database.prepare('SELECT n FROM t').all().map((r) => r.n)
  migrate(database, dir)
  migrate(database, dir)
  assert.deepEqual(rows(), [1, 2])
  writeFileSync(join(dir, '003-bad.sql'), 'INSERT INTO t VALUES (3); nonsense;')
  assert.throws(() => migrate(database, dir), /003-bad/)
  assert.deepEqual(rows(), [1, 2])
  database.close()
  rmSync(dir, { recursive: true })
})
