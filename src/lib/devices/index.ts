// Linked devices. A device signs in with a token of its own, never with a cookie, and its token opens only /api/device.
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { type Account, adminReady } from '../accounts.ts'
import { audit } from '../audit.ts'
import { ATTEMPT_WINDOW, type Client, MAX_ATTEMPTS, network } from '../auth/rules.ts'
import { db } from '../db.ts'
import type { Look } from './files.ts'
import { CODE_ALPHABET, CODE_LENGTH, CODE_LIFETIME, CODE_PREFIX, deviceName, MAX_WRONG_CODES, MAX_WRONG_TRIES, plainCode } from './rules.ts'

// On globalThis because Next bundles the pages and the routes apart.
const globals = globalThis as { arrmyWaiting?: Map<number, { until: number; look: Promise<Look> }> }
/** What lookFor in files.ts found last, by account. */
export const waitingCache = () => (globals.arrmyWaiting ??= new Map())
export const forgetWaiting = (accountId: number) => { waitingCache().delete(accountId) }

const sha256 = (secret: string) => createHash('sha256').update(secret).digest()

/** A one-time code for this account, instead of any earlier one. */
export function newCode(account: Account): { code: string; expiresAt: number } {
  const code = Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join(''), expiresAt = Date.now() + CODE_LIFETIME
  db().prepare('INSERT OR REPLACE INTO device_codes (account_id, prefix, code_hash, expires_at) VALUES (?, ?, ?, ?)')
    .run(account.id, code.slice(0, CODE_PREFIX), sha256(code), expiresAt)
  return { code, expiresAt }
}

/**
 * Trades a code for a device's token, or says why not. Wrong tries are kept with those of signing in, in buckets of their
 * own, so neither locks the other. Nothing is awaited between the check and the count, so parallel guesses all count.
 */
export function linkDevice(typed: unknown, name: unknown, client: Client): { token: string } | 'code' | 'tries' {
  const now = Date.now(), code = plainCode(typed)
  const limits = [[`link-ip:${network(client.ip)}`, MAX_ATTEMPTS], [`link:${client.tunnel ? 'tunnel' : 'lan'}`, MAX_WRONG_CODES]] as const
  db().prepare('DELETE FROM sign_in_attempts WHERE at <= ?').run(now - ATTEMPT_WINDOW)
  const wrong = db().prepare('SELECT count(*) AS n FROM sign_in_attempts WHERE bucket = ?')
  if (limits.some(([bucket, most]) => (wrong.get(bucket)!.n as number) >= most)) return 'tries'

  db().prepare('DELETE FROM device_codes WHERE expires_at <= ? OR wrong_tries >= ?').run(now, MAX_WRONG_TRIES)
  // deleted as it is read: a code works once
  const found = db().prepare('DELETE FROM device_codes WHERE code_hash = ? RETURNING account_id').get(sha256(code))
  if (!found) {
    db().prepare('UPDATE device_codes SET wrong_tries = wrong_tries + 1 WHERE prefix = ?').run(code.slice(0, CODE_PREFIX))
    const count = db().prepare('INSERT INTO sign_in_attempts (bucket, at) VALUES (?, ?)')
    for (const [bucket] of limits) count.run(bucket, now)
    return 'code'
  }
  const id = found.account_id as number, token = `${id}.${randomBytes(32).toString('base64url')}`, called = deviceName(name)
  db().prepare('INSERT OR REPLACE INTO devices (account_id, name, token_hash, created_at) VALUES (?, ?, ?, ?)').run(id, called, sha256(token), now)
  const { username } = db().prepare('SELECT username FROM accounts WHERE id = ?').get(id) as { username: string }
  audit(username, 'Device linked', { device: called, ip: client.ip })
  return { token }
}

/** The account whose device sent this Authorization header. */
export async function deviceAccount(authorization: string | null | undefined): Promise<Account | null> {
  const [, token, id] = /^Bearer ((\d{1,15})\.[\w-]{43})$/i.exec(authorization ?? '') ?? []
  if (!token) return null
  await adminReady() // a changed ADMIN_PASSWORD unlinks the Admin's device first
  const row = db().prepare('SELECT a.id, a.username, a.role, d.token_hash FROM devices d JOIN accounts a ON a.id = d.account_id WHERE a.id = ?')
    .get(Number(id)) as (Account & { token_hash: Uint8Array }) | undefined
  if (!row || !timingSafeEqual(row.token_hash, sha256(token))) return null
  // once a minute is enough for "Last sync": a download in parts would write at every part
  db().prepare('UPDATE devices SET seen_at = ?1 WHERE account_id = ?2 AND ifnull(seen_at, 0) < ?1 - 60000').run(Date.now(), row.id)
  return { id: row.id, username: row.username, role: row.role }
}

/** A route handler for a linked device only. */
export const forDevice = <Context>(work: (account: Account, request: Request, context: Context) => Promise<Response>) =>
  async (request: Request, context: Context): Promise<Response> => {
    const account = await deviceAccount(request.headers.get('authorization'))
    return account ? work(account, request, context) : Response.json({ error: 'token' }, { status: 401 })
  }

export const deviceOf = (accountId: number) =>
  db().prepare('SELECT name, created_at, seen_at FROM devices WHERE account_id = ?').get(accountId) as { name: string; created_at: number; seen_at: number | null } | undefined

export function unlinkDevice(account: Account): void {
  const gone = db().prepare('DELETE FROM devices WHERE account_id = ? RETURNING name').get(account.id)
  forgetWaiting(account.id)
  if (gone) audit(account.username, 'Device unlinked', { device: gone.name })
}

export const sends = (accountId: number) => db().prepare('SELECT send_to_device FROM accounts WHERE id = ?').get(accountId)?.send_to_device === 1
export const setSends = (accountId: number, on: boolean) => {
  forgetWaiting(accountId)
  db().prepare('UPDATE accounts SET send_to_device = ? WHERE id = ?').run(on ? 1 : 0, accountId)
}
