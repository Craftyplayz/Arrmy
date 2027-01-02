import { db } from './db.ts'

export type Problem = {
  id: number; kind: string; requestId: number | null; summary: string; detail: unknown
  status: 'open' | 'doctarr' | 'needs-admin' | 'resolved'; openedAt: string; resolvedAt: string | null; resolution: string | null
}

const toProblem = (row: any): Problem => ({
  id: row.id, kind: row.kind, requestId: row.request_id, summary: row.summary, detail: JSON.parse(row.detail), status: row.status,
  openedAt: new Date(row.opened_at).toISOString(), resolvedAt: row.resolved_at && new Date(row.resolved_at).toISOString(), resolution: row.resolution,
})

/** The existing one when this kind of Problem is already open for this Request. */
export function openProblem(kind: string, summary: string, detail: unknown, requestId?: number): Problem {
  db().prepare('INSERT INTO problems (kind, request_id, summary, detail, opened_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING')
    .run(kind, requestId ?? null, summary, JSON.stringify(detail ?? null), Date.now())
  return toProblem(db().prepare("SELECT * FROM problems WHERE kind = ? AND request_id IS ? AND status <> 'resolved'").get(kind, requestId ?? null))
}

export function resolveProblem(id: number, how: string): void {
  db().prepare("UPDATE problems SET status = 'resolved', resolved_at = ?, resolution = ? WHERE id = ? AND status <> 'resolved'").run(Date.now(), how, id)
}

/**
 * Closes a Request's open Problems, or only those of one kind, or only those opened up to a moment.
 * A Report stays unless the Request is being removed: it is about an Available Request, whose downloads say nothing of the fault.
 */
export function resolveProblemsOf(requestId: number, how: string, only: { kind?: string; openedBy?: number } = {}): void {
  db().prepare(`UPDATE problems SET status = 'resolved', resolved_at = ?, resolution = ?
    WHERE request_id = ? AND status <> 'resolved' AND kind = ifnull(?, kind) AND opened_at <= ?
    AND (kind NOT LIKE 'reported:%' OR kind = ? OR EXISTS (SELECT 1 FROM requests WHERE id = problems.request_id AND removing = 1))`)
    .run(Date.now(), how, requestId, only.kind ?? null, only.openedBy ?? Date.now(), only.kind ?? null)
}

/** Newest first; only the open ones unless asked for all. */
export const listProblems = (includeResolved = false): Problem[] =>
  db().prepare(`SELECT * FROM problems ${includeResolved ? '' : "WHERE status <> 'resolved'"} ORDER BY id DESC`).all().map(toProblem)

/** One Problem, resolved or not, without reading and parsing every Problem there ever was. */
export function problemById(id: number): Problem | undefined {
  const row = db().prepare('SELECT * FROM problems WHERE id = ?').get(id)
  return row && toProblem(row)
}

/** The last ones resolved, newest first. */
export const resolvedProblems = (limit: number): Problem[] =>
  db().prepare("SELECT * FROM problems WHERE status = 'resolved' ORDER BY id DESC LIMIT ?").all(limit).map(toProblem)

/** One Request's, resolved ones too, newest first: its page does not read every Problem there ever was. */
export const problemsOf = (requestId: number): Problem[] =>
  db().prepare('SELECT * FROM problems WHERE request_id = ? ORDER BY id DESC').all(requestId).map(toProblem)

export function setProblemStatus(id: number, status: Problem['status']): void {
  if (status === 'resolved') resolveProblem(id, 'Marked as resolved')
  // a resolved one stays resolved: if the Problem comes back, it is a new one
  else db().prepare("UPDATE problems SET status = ? WHERE id = ? AND status <> 'resolved'").run(status, id)
}
