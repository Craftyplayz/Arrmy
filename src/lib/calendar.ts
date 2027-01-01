// The calendar feed's token, one per account. A calendar app sends no cookie, so the address itself is the key.
import { createHash, randomBytes } from 'node:crypto'
import { type Account, adminReady } from './accounts.ts'
import { audit } from './audit.ts'
import { db } from './db.ts'

const sha256 = (secret: string) => createHash('sha256').update(secret).digest()

/** A new token instead of any earlier one. Only its hash is kept, so this is the one time it can be shown. */
export function newCalendarToken(account: Account): string {
  const token = randomBytes(32).toString('base64url')
  db().prepare('INSERT OR REPLACE INTO calendar_tokens (account_id, token_hash, created_at) VALUES (?, ?, ?)').run(account.id, sha256(token), Date.now())
  audit(account.username, 'Calendar link made')
  return token
}

export async function isCalendarToken(token: string): Promise<boolean> {
  await adminReady() // a changed ADMIN_PASSWORD takes effect first
  return !!db().prepare('SELECT 1 FROM calendar_tokens WHERE token_hash = ?').get(sha256(token))
}

export const calendarMadeAt = (accountId: number) =>
  db().prepare('SELECT created_at FROM calendar_tokens WHERE account_id = ?').get(accountId)?.created_at as number | undefined

export function removeCalendar(account: Account): void {
  if (db().prepare('DELETE FROM calendar_tokens WHERE account_id = ?').run(account.id).changes) audit(account.username, 'Calendar link removed')
}
