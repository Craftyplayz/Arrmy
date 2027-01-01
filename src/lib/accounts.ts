import { createHash, randomBytes } from 'node:crypto'
import { tautulliUsers } from './apps/tautulli.ts'
import { audit } from './audit.ts'
import { hashPassword, verifyPassword } from './auth/password.ts'
import {
  ATTEMPT_WINDOW, bucketsFor, type Client, isLocked, MAX_ATTEMPTS, MAX_TUNNEL_CHECKS, passwordProblem, renewedExpiry, SESSION_LIFETIME, usernameProblem,
} from './auth/rules.ts'
import { db } from './db.ts'
import { env } from './env.ts'

export type Account = { id: number; username: string; role: 'admin' | 'requester' }
type Row = Account & { password_hash: string }

// --- The Admin, who follows the environment

let admin: Promise<void> | undefined

/** Runs syncAdmin once per start. Every sign-in and session lookup waits for it. */
export const adminReady = () => (admin ??= syncAdmin().catch((error) => { admin = undefined; throw error }))

export async function syncAdmin(): Promise<void> {
  const username = env.ADMIN_USERNAME?.trim(), password = env.ADMIN_PASSWORD
  const row = db().prepare("SELECT * FROM accounts WHERE role = 'admin'").get() as Row | undefined
  const problem = !username || !password ? 'ADMIN_USERNAME and ADMIN_PASSWORD are not both set.'
    : usernameProblem(username) ?? passwordProblem(password)
      ?? (db().prepare("SELECT 1 FROM accounts WHERE username = ? AND role = 'requester'").get(username) && 'A Requester has the ADMIN_USERNAME.')
  if (problem || !username || !password) {
    console.error(`[auth] The Admin cannot sign in: ${problem}`)
    // the row stays, because Requests point at it, but nothing opens it until the environment is right again
    if (row) setPassword(row.id, '')
    return
  }
  if (!row) {
    const { changes } = db().prepare("INSERT INTO accounts (username, role, password_hash) VALUES (?, 'admin', ?) ON CONFLICT DO NOTHING")
      .run(username, await hashPassword(password))
    if (changes) audit('arrmy', 'Admin account created', { username })
    return
  }
  const samePassword = await verifyPassword(password, row.password_hash)
  if (samePassword && row.username === username) return
  if (!samePassword) {
    // no hash: the environment was broken until now, which is no new password
    if (row.password_hash) dropWatchlists(row.id)
    setPassword(row.id, await hashPassword(password))
  }
  db().prepare('UPDATE accounts SET username = ? WHERE id = ?').run(username, row.id)
  audit('arrmy', 'Admin account updated from the environment', { username })
}

/** Also signs the person out everywhere, unlinks the device and ends the calendar address. */
function setPassword(id: number, hash: string) {
  db().prepare('DELETE FROM devices WHERE account_id = ?').run(id)
  db().prepare('DELETE FROM device_codes WHERE account_id = ?').run(id)
  db().prepare('DELETE FROM calendar_tokens WHERE account_id = ?').run(id)
  db().prepare('DELETE FROM sessions WHERE account_id = ?').run(id)
  db().prepare('UPDATE accounts SET password_hash = ? WHERE id = ?').run(hash, id)
}

/** On a new password, not in setPassword: that also runs on every start while the Admin's environment is broken. */
const dropWatchlists = (id: number) => db().prepare('DELETE FROM watchlists WHERE account_id = ?').run(id)

// --- Requesters, managed by the Admin. Each returns what went wrong, or undefined.

export const listAccounts = () => db().prepare('SELECT id, username, role FROM accounts ORDER BY role, username').all() as Account[]

const requesterName = (id: number) =>
  db().prepare("SELECT username FROM accounts WHERE id = ? AND role = 'requester'").get(id)?.username as string | undefined

export async function createRequester(actor: string, username: string, password: string): Promise<string | undefined> {
  const problem = usernameProblem(username) ?? passwordProblem(password)
  if (problem) return problem
  const hash = await hashPassword(password)
  // Requests go by username, so a new person must not get those of a deleted account
  if (db().prepare('SELECT 1 FROM requests WHERE requested_by = ? COLLATE NOCASE AND NOT EXISTS (SELECT 1 FROM accounts WHERE username = ?)').get(username, username)) {
    return 'There are still Requests by an earlier account with that username. Choose another username, or Remove those Requests first.'
  }
  const { changes } = db().prepare("INSERT INTO accounts (username, role, password_hash) VALUES (?, 'requester', ?) ON CONFLICT DO NOTHING").run(username, hash)
  if (!changes) return 'That username is taken.'
  audit(actor, 'Account created', { username })
}

export async function resetPassword(actor: string, id: number, password: string): Promise<string | undefined> {
  const problem = passwordProblem(password)
  if (problem) return problem
  const hash = await hashPassword(password)
  const username = requesterName(id)
  if (!username) return 'That account no longer exists.'
  setPassword(id, hash)
  dropWatchlists(id)
  audit(actor, 'Password reset', { username })
}

export function deleteRequester(actor: string, id: number): string | undefined {
  const username = requesterName(id)
  if (!username) return 'That account no longer exists.'
  db().prepare('DELETE FROM accounts WHERE id = ?').run(id) // its sessions go with it
  audit(actor, 'Account deleted', { username })
}

/** The names to choose from (recorded plays, Tautulli's users, those already chosen), and the one chosen for each account. */
export async function playNames(): Promise<{ names: string[]; chosen: Map<number, string> }> {
  const users = !env.TAUTULLI_API_KEY ? [] : await tautulliUsers().catch((error: Error) => { console.error(`[accounts] ${error.message}`); return [] })
  const recorded = db().prepare('SELECT DISTINCT who FROM plays').all().map((r) => r.who as string)
  const rows = db().prepare('SELECT id, plays_as FROM accounts WHERE plays_as IS NOT NULL').all()
  const chosen = new Map(rows.map((r) => [r.id as number, r.plays_as as string]))
  // a chosen name stays listed, or saving while Tautulli is down would clear it
  return { names: [...new Set([...recorded, ...users, ...chosen.values()])].sort((a, b) => a.localeCompare(b)), chosen }
}

/** '' means none, and then no plays are shown. One name belongs to one account, so nobody is shown another's plays. */
export async function setPlaysAs(actor: string, id: number, name: string): Promise<string | undefined> {
  const account = listAccounts().find((a) => a.id === id)
  if (!account) return 'That account no longer exists.'
  const { names, chosen } = await playNames()
  if (name && !names.includes(name)) return 'Plex has nobody under that name.'
  const other = name && listAccounts().find((a) => a.id !== id && chosen.get(a.id) === name)
  if (other) return `That name is already chosen for ${other.username}.`
  db().prepare('UPDATE accounts SET plays_as = ? WHERE id = ?').run(name || null, id)
  audit(actor, 'Plex name set', { username: account.username, name })
}

// --- Signing in

/** The form a username takes in the lookup, the rate limit and the device cookie. */
const signInName = (username: string) => username.trim().toLowerCase().slice(0, 64)

/** What a device cookie is signed for: this username with its current password, so a password reset ends it. */
export async function devicePurpose(username: string): Promise<string> {
  await adminReady()
  const name = signInName(username)
  const hash = db().prepare('SELECT password_hash FROM accounts WHERE username = ?').get(name)?.password_hash ?? ''
  return `device:${name}:${createHash('sha256').update(String(hash)).digest('base64url').slice(0, 16)}`
}

const UNKNOWN_ROWS_PER_MINUTE = 10
let unknown = { since: 0, rows: 0, lastId: 0, more: 0 }

/**
 * Failed tries on usernames that do not exist have no limit of their own, so a flood would fill the disk: past 10 rows
 * a minute they are counted on the last row. Always one write, so the time taken does not tell which usernames exist.
 * The name itself is not kept: people type passwords into the username box.
 */
function auditUnknown(detail: Record<string, unknown>, now: number) {
  if (now - unknown.since >= 60_000) unknown = { since: now, rows: 0, lastId: 0, more: 0 }
  if (unknown.rows < UNKNOWN_ROWS_PER_MINUTE) {
    audit('arrmy', 'Sign-in failed', { username: '(unknown)', ...detail })
    unknown.rows++
    unknown.lastId = db().prepare('SELECT last_insert_rowid() AS id').get()!.id as number
  } else {
    db().prepare("UPDATE audit_log SET detail = json_set(detail, '$.more', CAST(? AS INTEGER)) WHERE id = ?").run(++unknown.more, unknown.lastId)
  }
}

let tunnelChecks = 0

/** The new session's id, or why not. device: the id from this browser's device cookie for this username, if any. */
export async function signIn(username: string, password: string, client: Client, device?: string): Promise<{ session: string } | { problem: string }> {
  await adminReady()
  const name = signInName(username), now = Date.now()
  const buckets = bucketsFor(name, client, device)
  const failures = db().prepare('SELECT at FROM sign_in_attempts WHERE bucket = ?')
  const failedAt = () => buckets.map((bucket) => failures.all(bucket).map((row) => row.at as number))

  db().prepare('DELETE FROM sign_in_attempts WHERE at <= ?').run(now - ATTEMPT_WINDOW)
  // not written to the audit log: a flood of these must not fill the disk; the failure that caused the lock is there
  if (failedAt().some((at) => isLocked(at, now))) return { problem: 'Too many tries. Wait 15 minutes and try again.' }

  const capped = client.tunnel && !device
  if (capped && tunnelChecks >= MAX_TUNNEL_CHECKS) return { problem: 'Arrmy is busy. Try again in a moment.' }

  // Counted before the slow check and taken back on success, so parallel guesses cannot slip under the limit.
  const add = db().prepare('INSERT INTO sign_in_attempts (bucket, at) VALUES (?, ?)')
  const attempts = buckets.map((bucket) => add.run(bucket, now).lastInsertRowid)

  const row = db().prepare('SELECT * FROM accounts WHERE username = ?').get(name) as Row | undefined
  if (capped) tunnelChecks++
  let correct
  try {
    correct = await verifyPassword(password, row?.password_hash)
  } finally {
    if (capped) tunnelChecks--
  }
  if (!correct || !row) {
    const detail = { ip: client.ip, ...(failedAt().some((at) => at.length >= MAX_ATTEMPTS) && { locked: true }) }
    if (row) audit('arrmy', 'Sign-in failed', { username: row.username, ...detail })
    else auditUnknown(detail, now)
    return { problem: 'Wrong username or password.' }
  }
  const takeBack = db().prepare('DELETE FROM sign_in_attempts WHERE rowid = ?')
  for (const id of attempts) takeBack.run(id)
  const session = createSession(row.id, row.password_hash)
  if (!session) return { problem: 'Wrong username or password.' }
  audit(row.username, 'Signed in', { ip: client.ip })
  return { session }
}

// --- Sessions

/** Nothing when the account was deleted or its password changed while the old one was being checked. */
export function createSession(accountId: number, passwordHash: string, now = Date.now()): string | undefined {
  db().prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now)
  const id = randomBytes(32).toString('base64url')
  const { changes } = db().prepare('INSERT INTO sessions SELECT ?, id, ? FROM accounts WHERE id = ? AND password_hash = ?')
    .run(id, now + SESSION_LIFETIME, accountId, passwordHash)
  if (changes) return id
}

export function sessionAccount(session: string, now = Date.now()): Account | null {
  const row = db().prepare(
    'SELECT a.id, a.username, a.role, s.expires_at FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE s.id = ? AND s.expires_at > ?',
  ).get(session, now) as (Account & { expires_at: number }) | undefined
  if (!row) return null
  const expiry = renewedExpiry(row.expires_at, now)
  if (expiry) db().prepare('UPDATE sessions SET expires_at = ? WHERE id = ?').run(expiry, session)
  return { id: row.id, username: row.username, role: row.role }
}

export const deleteSession = (session: string) => { db().prepare('DELETE FROM sessions WHERE id = ?').run(session) }
