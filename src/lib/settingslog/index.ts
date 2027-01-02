// The settings-change log: every 30 minutes each app's settings are compared with the last read.
import { db } from '../db.ts'
import { env } from '../env.ts'
import { READERS, type Readers } from './read.ts'
import { diff, flatten, type Snapshot } from './rules.ts'

const EVERY = 30 * 60_000
const KEEP = 90 * 24 * 3600_000
const MOST = 500

export type SettingsChange = { at: number; app: string; path: string; old: string | null; new: string | null }

/** Newest first. */
export function settingsChanges(limit = 200): SettingsChange[] {
  return db().prepare('SELECT at, app, path, old_value AS "old", new_value AS "new" FROM settings_changes ORDER BY id DESC LIMIT ?')
    .all(limit) as SettingsChange[]
}

function record(app: string, snapshot: Snapshot, now: number) {
  const database = db()
  database.exec('BEGIN IMMEDIATE')
  try {
    const last = database.prepare('SELECT data FROM settings_snapshots WHERE app = ?').get(app) as { data: string } | undefined
    const data = JSON.stringify(snapshot)
    // most rounds find nothing new: no compare and no write then
    if (last?.data === data) return database.exec('COMMIT')
    let changes = last ? diff(JSON.parse(last.data), snapshot) : []
    if (changes.length > MOST) changes = [{ path: '(many)', old: null, new: `${changes.length} settings changed` }]
    const add = database.prepare('INSERT INTO settings_changes (at, app, path, old_value, new_value) VALUES (?, ?, ?, ?, ?)')
    for (const c of changes) add.run(now, app, c.path, c.old, c.new)
    database.prepare('INSERT INTO settings_snapshots (app, data) VALUES (?, ?) ON CONFLICT (app) DO UPDATE SET data = excluded.data')
      .run(app, data)
    database.exec('COMMIT')
  } catch (error) {
    database.exec('ROLLBACK')
    throw error
  }
}

const failed = new Map<string, string>()

/** One round. An app that cannot be read is skipped and keeps its snapshot. */
export async function compareSettings(readers: Readers = READERS, now = Date.now()): Promise<void> {
  await Promise.all(Object.entries(readers).map(async ([app, read]) => {
    try {
      // without the secret a hidden value's fingerprint could be guessed back
      if (!env.SESSION_SECRET) throw new Error('SESSION_SECRET is not set')
      record(app, flatten(await read(), env.SESSION_SECRET), now)
      failed.delete(app)
    } catch (error) {
      const message = (error as Error).message
      // said once per change, not every round
      if (failed.get(app) !== message) console.error(`[settingslog] ${app}: ${message}`)
      failed.set(app, message)
    }
  }))
  db().prepare('DELETE FROM settings_changes WHERE at < ?').run(now - KEEP)
}

const shared = globalThis as { arrmySettingsLogStarted?: boolean }

export function startSettingsLog(): void {
  if (shared.arrmySettingsLogStarted) return
  shared.arrmySettingsLogStarted = true
  const tick = async () => {
    try {
      await compareSettings()
    } catch (error) {
      console.error(`[settingslog] ${(error as Error).message}`)
    }
    setTimeout(tick, EVERY).unref()
  }
  void tick()
}
