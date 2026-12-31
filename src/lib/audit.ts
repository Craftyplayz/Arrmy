import { db } from './db.ts'

/** actor: a username, 'arrmy' or 'doctarr'. Never put a password, token or session id in detail. */
export function audit(actor: string, action: string, detail?: Record<string, unknown>): void {
  db().prepare('INSERT INTO audit_log (at, actor, action, detail) VALUES (?, ?, ?, ?)')
    .run(new Date().toISOString(), actor, action, detail ? JSON.stringify(detail) : null)
}

/** Newest first. */
export function auditLog(limit = 100) {
  return db().prepare('SELECT at, actor, action, detail FROM audit_log ORDER BY id DESC LIMIT ?').all(limit) as
    { at: string; actor: string; action: string; detail: string | null }[]
}
