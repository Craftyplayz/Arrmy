// A Requester's Plex login is their own plex.tv account: Arrmy only invites their email into the owner's Plex Home.
import { inviteToPlexHome } from '../apps/plex.ts'
import { audit } from '../audit.ts'
import { db } from '../db.ts'

/** What is wrong with an email for a Plex invite, or undefined. */
export function emailProblem(email: string): string | undefined {
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return 'That is not an email address.'
}

/** Sends the invite and keeps the outcome. Never throws for a Plex that fails; returns the outcome in words. */
export async function invitePlex(actor: string, account: { id: number; username: string }, email: string): Promise<string> {
  let reason: string | null = null
  try {
    await inviteToPlexHome(email)
  } catch (error) {
    reason = error instanceof Error ? error.message : String(error)
  }
  // SELECT: writes nothing when the account was deleted meanwhile
  db().prepare(`INSERT INTO plex_invites SELECT id, ?, ? FROM accounts WHERE id = ?
    ON CONFLICT DO UPDATE SET email = excluded.email, reason = excluded.reason`).run(email, reason, account.id)
  // not the reason: plex.tv can quote the email, and the audit log outlives the account
  audit(actor, 'Plex invite', { username: account.username, ...(reason ? { failed: true } : { sent: true }) })
  return reason ? `Plex: failed: ${reason}` : `Plex: invite sent to ${email}.`
}

/** What the Admin page says about a Requester's Plex invite. */
export function plexInviteSays(accountId: number): string {
  const row = db().prepare('SELECT email, reason FROM plex_invites WHERE account_id = ?').get(accountId) as { email: string; reason: string | null } | undefined
  if (!row) return 'no invite sent'
  return row.reason ? `invite to ${row.email} failed: ${row.reason}` : `invite sent to ${row.email}; they accept it on plex.tv`
}
