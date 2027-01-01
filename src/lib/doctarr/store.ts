import { db } from '../db.ts'
import type { Release } from '../requests/rules.ts'
import { DAILY_RUNS, type Step } from './rules.ts'

export type DoctarrRun = {
  id: number; problemId: number; kind: 'investigation' | 'reply'; model: string; startedAt: string; endedAt: string | null
  sessionId: string | null; answer: string | null; error: string | null
  /** Whether Arrmy saw the Problem resolve; null until it has checked. */
  solved: boolean | null
  steps: Step[]
}
const DAY = 86_400_000

function toRuns(rows: any[]): DoctarrRun[] {
  if (!rows.length) return []
  const stepsOf = db().prepare('SELECT at, kind, command, ok, result FROM doctarr_steps WHERE run_id = ? ORDER BY id')
  return rows.map((row) => ({
    id: row.id, problemId: row.problem_id, kind: row.kind, model: row.model,
    startedAt: new Date(row.started_at).toISOString(), endedAt: row.ended_at && new Date(row.ended_at).toISOString(),
    sessionId: row.session_id, answer: row.answer, error: row.error, solved: row.solved === null ? null : !!row.solved,
    steps: (stepsOf.all(row.id) as any[]).map((s) => ({ at: new Date(s.at).toISOString(), kind: s.kind, command: s.command, ok: !!s.ok, result: s.result })),
  }))
}

/** Newest first, with steps. */
export const doctarrRuns = (limit = 50): DoctarrRun[] => toRuns(db().prepare('SELECT * FROM doctarr_runs ORDER BY id DESC LIMIT ?').all(limit))

/** Oldest first, with steps. */
export const runsForProblem = (problemId: number): DoctarrRun[] => toRuns(db().prepare('SELECT * FROM doctarr_runs WHERE problem_id = ? ORDER BY id').all(problemId))

/** The newest investigations that solved another Problem of this kind, with steps. */
export const solvedRuns = (kind: string, notProblem: number, limit = 3): DoctarrRun[] =>
  toRuns(db().prepare(`SELECT r.* FROM doctarr_runs r JOIN problems p ON p.id = r.problem_id
    WHERE p.kind = ? AND r.problem_id <> ? AND r.kind = 'investigation' AND r.solved = 1 ORDER BY r.id DESC LIMIT ?`).all(kind, notProblem, limit))

const SAMPLES_KEPT = 60
/** Keeps the day's first reading of each disk, and 60 days of them. */
export function addDiskSamples(disks: { name: string; free: number }[], now = Date.now()) {
  const add = db().prepare('INSERT OR IGNORE INTO disk_samples (day, name, free) VALUES (?, ?, ?)')
  const day = (at: number) => new Date(at).toISOString().slice(0, 10)
  for (const d of disks) if (add.run(day(now), d.name, d.free).changes) db().prepare('DELETE FROM disk_samples WHERE day < ?').run(day(now - SAMPLES_KEPT * DAY))
}
export const diskSamples = (name: string) => db().prepare('SELECT day, free FROM disk_samples WHERE name = ? ORDER BY day').all(name) as { day: string; free: number }[]

export const runsToday =(kind: DoctarrRun['kind'], now = Date.now()) =>
  db().prepare('SELECT count(*) AS n FROM doctarr_runs WHERE kind = ? AND started_at > ?').get(kind, now - DAY)!.n as number

export const requestRunsToday = (now = Date.now()) =>
  db().prepare(`SELECT count(*) AS n FROM doctarr_runs r JOIN problems p ON p.id = r.problem_id
    WHERE r.kind = 'investigation' AND r.started_at > ? AND p.request_id IS NOT NULL`).get(now - DAY)!.n as number

export const activeRun = () => db().prepare('SELECT id, problem_id AS problemId, kind FROM doctarr_runs WHERE ended_at IS NULL').get() as { id: number; problemId: number; kind: DoctarrRun['kind'] } | undefined

/** today: investigations started in the last 24 hours. running: the Problem being looked at. */
export const doctarrBudget = (): { today: number; dailyLimit: number; running: number | null } =>
  ({ today: runsToday('investigation'), dailyLimit: DAILY_RUNS, running: activeRun()?.problemId ?? null })

/** Fails when one is active: the database allows only one unfinished run. */
export const startRun = (problemId: number, kind: DoctarrRun['kind'], model: string) =>
  Number(db().prepare('INSERT INTO doctarr_runs (problem_id, kind, model, started_at) VALUES (?, ?, ?, ?)').run(problemId, kind, model, Date.now()).lastInsertRowid)

export const endRun = (id: number, end: { sessionId: string | null; answer: string | null; error: string | null }) =>
  !!db().prepare('UPDATE doctarr_runs SET ended_at = ?, session_id = ?, answer = ?, error = ? WHERE id = ? AND ended_at IS NULL')
    .run(Date.now(), end.sessionId, end.answer, end.error, id).changes

export const addStep = (runId: number, step: Omit<Step, 'at'>) =>
  db().prepare('INSERT INTO doctarr_steps (run_id, at, kind, command, ok, result) VALUES (?, ?, ?, ?, ?, ?)').run(runId, Date.now(), step.kind, step.command, step.ok ? 1 : 0, step.result)

/** Finished runs whose effect Arrmy has not judged yet. */
export const runsUnchecked = () =>
  db().prepare('SELECT id, problem_id AS problemId, ended_at AS endedAt FROM doctarr_runs WHERE ended_at IS NOT NULL AND solved IS NULL').all() as { id: number; problemId: number; endedAt: number }[]
export const markSolved = (id: number, solved: boolean) => db().prepare('UPDATE doctarr_runs SET solved = ? WHERE id = ?').run(solved ? 1 : 0, id)

export function savedReleases(problemId: number): { at: string; list: Release[] } | undefined {
  const row = db().prepare('SELECT at, list FROM doctarr_releases WHERE problem_id = ?').get(problemId) as { at: number; list: string } | undefined
  return row && { at: new Date(row.at).toISOString(), list: JSON.parse(row.list) }
}
export const saveReleases = (problemId: number, list: Release[]) =>
  db().prepare('INSERT INTO doctarr_releases VALUES (?, ?, ?) ON CONFLICT (problem_id) DO UPDATE SET at = excluded.at, list = excluded.list').run(problemId, Date.now(), JSON.stringify(list))

export type Ask = { id: number; problem_id: number; action: 'movie' | 'show' | 'torrent' | 'request' | 'replace'; target: string; name: string; text: string; status: string; queued: number; created_at: number }
export const pendingAsks = (problemId: number, now = Date.now()) =>
  db().prepare("SELECT * FROM doctarr_asks WHERE problem_id = ? AND status = 'pending' AND created_at > ? ORDER BY id").all(problemId, now - DAY) as Ask[]
export const getAsk = (id: number) => db().prepare('SELECT * FROM doctarr_asks WHERE id = ?').get(id) as Ask | undefined
export const addAsk = (a: Pick<Ask, 'problem_id' | 'action' | 'target' | 'name' | 'text'>) =>
  db().prepare('INSERT INTO doctarr_asks (problem_id, action, target, name, text, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(a.problem_id, a.action, a.target, a.name, a.text, Date.now())
export const setQueued = (id: number) => db().prepare('UPDATE doctarr_asks SET queued = 1 WHERE id = ?').run(id)
export const cancelAsks = (problemId: number) => db().prepare("UPDATE doctarr_asks SET status = 'cancelled', decided_at = ? WHERE problem_id = ? AND status = 'pending'").run(Date.now(), problemId)

/** True once only, and only within a day of asking: two clicks cannot act twice. */
export const claimAsk = (id: number, status: 'approved' | 'cancelled', now = Date.now()) =>
  !!db().prepare("UPDATE doctarr_asks SET status = ?, decided_at = ? WHERE id = ? AND status = 'pending' AND created_at > ?").run(status, now, id, now - DAY).changes
export const setOutcome = (id: number, outcome: string) => db().prepare('UPDATE doctarr_asks SET outcome = ? WHERE id = ?').run(outcome, id)

export function transaction(work: () => void) {
  db().exec('BEGIN IMMEDIATE')
  try {
    work()
    db().exec('COMMIT')
  } catch (error) {
    db().exec('ROLLBACK')
    throw error
  }
}
