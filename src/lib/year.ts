// The figures of /account/year. Always of the account given, which is the session's.
import type { Account } from './accounts.ts'
import { absUsers } from './apps/abs-users.ts'
import { listeningDays, mediaProgress } from './apps/audiobookshelf.ts'
import { db } from './db.ts'
import { finishedBooks, listenedSeconds, type Play, watched } from './yearrules.ts'

/**
 * null: the Admin has not chosen the account's Plex name. Never by the username: a Plex friend, or an account deleted
 * and made again, can carry the same name and is someone else.
 */
export function watchedIn(account: Account, year: number) {
  const name = (db().prepare('SELECT plays_as FROM accounts WHERE id = ?').get(account.id)?.plays_as ?? null) as string | null
  if (!name) return null
  return watched(db().prepare('SELECT who, media_type, rating_key, watched_at, complete, seconds FROM plays WHERE who = ?').all(name) as Play[], year)
}

/** null: no Audiobookshelf user. A string: why it could not be read. */
export async function listenedIn(account: Account, year: number): Promise<{ seconds: number; books: number } | string | null> {
  try {
    // only the user Arrmy made for this account: one that existed under the same name can be another person's
    const row = db().prepare("SELECT app_user_id FROM shared_accounts WHERE account_id = ? AND app = 'audiobookshelf' AND state = 'made'").get(account.id)
    let id = row?.app_user_id as string | null | undefined
    // the Admin set Audiobookshelf up by hand: its user there is the one of exactly this name, or else the only one
    // of this name in another case ("Crafty" for crafty). Two of those could be two people, so neither is taken.
    if (!id && account.role === 'admin') {
      const same = await absUsers.named(account.username, 5000)
      id = (same.find((u) => u.username === account.username) ?? (same.length === 1 ? same[0] : undefined))?.id
    }
    if (!id) return null
    const [days, progress] = await Promise.all([listeningDays(id, 5000), mediaProgress(id, 5000)])
    return { seconds: listenedSeconds(days, year), books: finishedBooks(progress, year) }
  } catch (error) {
    console.error(`[year] audiobookshelf: ${(error as Error).message}`)
    return 'Audiobookshelf is not answering, so listening is missing here.'
  }
}
