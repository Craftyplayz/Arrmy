import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync, type StatementSync } from 'node:sqlite'
import { env } from './env.ts'

let shared: DatabaseSync | undefined

export function db(): DatabaseSync {
  if (shared) return shared
  const file = env.ARRMY_DB
  mkdirSync(dirname(file), { recursive: true })
  const database = new DatabaseSync(file, { timeout: 5000 })
  database.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON')
  // a write does not wait for the disk: a power cut can lose the last few, never corrupt the file, and a crash of Arrmy loses none
  database.exec('PRAGMA synchronous = NORMAL')
  migrate(database)
  // A query is compiled once, not at each use: compiling was half of what a small query took, and a list of Requests runs thousands.
  // The few queries built with a varying number of ?s would pile up, so the lot is dropped at 500.
  const prepare = database.prepare.bind(database), kept = new Map<string, StatementSync>()
  database.prepare = (sql: string) => {
    let statement = kept.get(sql)
    if (!statement) {
      if (kept.size >= 500) kept.clear()
      kept.set(sql, (statement = prepare(sql)))
    }
    return statement
  }
  return (shared = database)
}

// cwd is the project root in dev and the standalone folder in the container (server.js chdirs there)
export function migrate(database: DatabaseSync, dir = join(/*turbopackIgnore: true*/ process.cwd(), 'src', 'db', 'migrations')) {
  database.exec('CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY)')
  const done = database.prepare('SELECT 1 FROM migrations WHERE name = ?')
  for (const name of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    database.exec('BEGIN IMMEDIATE')
    try {
      if (!done.get(name)) {
        database.exec(readFileSync(join(dir, name), 'utf8'))
        database.prepare('INSERT INTO migrations (name) VALUES (?)').run(name)
      }
      database.exec('COMMIT')
    } catch (error) {
      database.exec('ROLLBACK')
      throw new Error(`Migration ${name} failed`, { cause: error })
    }
  }
}
