// A Requester's accounts in Audiobookshelf and Kavita, with the same username and password.
// The password is only passed through: never store it, log it or let it into a reason.
import { absUsers } from '../apps/abs-users.ts'
import { kavitaUsers } from '../apps/kavita.ts'
import { audit } from '../audit.ts'
import { db } from '../db.ts'

type App = 'audiobookshelf' | 'kavita'
type State = 'made' | 'existed' | 'not-made'
type Row = { account_id: number; app: App; state: State; app_user_id: string | null; reason: string | null }
type Users<U extends { id: string | number }> = {
  named: (username: string) => Promise<U[]>
  create: (username: string, password: string, created: (id: U['id']) => void) => Promise<void>
  setPassword: (user: U, password: string) => Promise<void>
  remove: (user: U) => Promise<void>
}

const NAMES: Record<App, string> = { audiobookshelf: 'Audiobookshelf', kavita: 'Kavita' }

/** Makes the account in one app, or gives the one Arrmy made there the new password. Returns the outcome in words. */
async function share<U extends { id: string | number }>(
  app: App, users: Users<U>, account: { id: number; username: string }, password: string,
): Promise<string> {
  const row = db().prepare('SELECT * FROM shared_accounts WHERE account_id = ? AND app = ?').get(account.id, app) as Row | undefined
  if (row?.state === 'existed') return 'already existed, left alone'
  let state: State = row?.state ?? 'not-made', userId = row?.app_user_id ?? null
  const save = (next: State, reason: string | null = null) => {
    state = next
    // SELECT: writes nothing when the account was deleted meanwhile
    db().prepare(`INSERT INTO shared_accounts SELECT id, ?, ?, ?, ? FROM accounts WHERE id = ?
      ON CONFLICT DO UPDATE SET state = excluded.state, app_user_id = excluded.app_user_id, reason = excluded.reason`)
      .run(app, state, userId, reason, account.id)
  }
  try {
    const same = await users.named(account.username)
    // id and name: a reinstalled Kavita gives the same ids to other people
    const ours = same.find((user) => String(user.id) === userId)
    if (ours) {
      const changed = state === 'made'
      await users.setPassword(ours, password)
      save('made')
      return changed ? 'password changed' : 'made'
    }
    userId = null
    if (same.length) {
      save('existed')
      return 'already existed, left alone'
    }
    state = 'not-made'
    await users.create(account.username, password, (id) => {
      userId = String(id)
      save('not-made', 'Creating it did not finish.')
    })
    save('made')
    return 'made'
  } catch (error) {
    // the app clients keep the answer's text out of errors from calls that carry a password
    const reason = error instanceof Error ? error.message : String(error)
    save(state, reason)
    return `${state === 'made' ? 'password not changed' : 'not made'}: ${reason}`
  }
}

const running = new Map<number, Promise<unknown>>()

/**
 * After a Requester is created or gets a new password. Never throws for an app that fails; returns the outcomes in words.
 * One run at a time per account: two at once would both create, and the loser would record "not made" over "made".
 */
export const shareAccount = (actor: string, account: { id: number; username: string }, password: string): Promise<string> =>
  queued(account.id, () => shareNow(actor, account, password))

function queued(id: number, work: () => Promise<string>): Promise<string> {
  const run = (running.get(id) ?? Promise.resolve()).then(work)
  const idle = run.catch(() => {}).then(() => { if (running.get(id) === idle) running.delete(id) })
  running.set(id, idle)
  return run
}

async function shareNow(actor: string, account: { id: number; username: string }, password: string): Promise<string> {
  const [audiobookshelf, kavita] = await Promise.all([
    share('audiobookshelf', absUsers, account, password),
    share('kavita', kavitaUsers, account, password),
  ])
  audit(actor, 'Shared accounts', { username: account.username, audiobookshelf, kavita })
  return `Audiobookshelf: ${audiobookshelf}. Kavita: ${kavita}.`
}

/** Removes the user Arrmy made in one app, also one whose creation did not finish. Returns the outcome in words. */
async function unshare<U extends { id: string | number }>(app: App, users: Users<U>, account: { id: number; username: string }): Promise<string> {
  const row = db().prepare('SELECT * FROM shared_accounts WHERE account_id = ? AND app = ?').get(account.id, app) as Row | undefined
  if (row?.state === 'existed') return 'already existed, left alone'
  if (!row?.app_user_id) return 'none made'
  try {
    // id and name, as in share: the same id under another name is not ours
    const ours = (await users.named(account.username)).find((user) => String(user.id) === row.app_user_id)
    if (!ours) return 'already gone'
    await users.remove(ours)
    return 'removed'
  } catch (error) {
    return `not removed: ${error instanceof Error ? error.message : String(error)}`
  }
}

/**
 * Before a Requester is deleted: the rows this reads go with the account. Never throws for an app that fails;
 * returns the outcomes in words. Waits for a run of shareAccount, which would otherwise create after this looked.
 */
export const unshareAccount = (actor: string, account: { id: number; username: string }): Promise<string> =>
  queued(account.id, async () => {
    const [audiobookshelf, kavita] = await Promise.all([unshare('audiobookshelf', absUsers, account), unshare('kavita', kavitaUsers, account)])
    audit(actor, 'Shared accounts removed', { username: account.username, audiobookshelf, kavita })
    return `Audiobookshelf: ${audiobookshelf}. Kavita: ${kavita}.`
  })

/** Per app, what the Admin page says about a Requester's account there. */
export function sharedAccounts(accountId: number): { app: string; says: string }[] {
  const rows = db().prepare('SELECT * FROM shared_accounts WHERE account_id = ?').all(accountId) as Row[]
  return (Object.keys(NAMES) as App[]).map((app) => {
    const { state, reason } = rows.find((row) => row.app === app) ?? { state: 'not-made', reason: 'Not tried yet.' }
    return {
      app: NAMES[app],
      says: state === 'existed' ? 'already existed; Arrmy leaves it and its password alone'
        : state === 'not-made' ? `not made: ${reason}`
          : reason ? `made by Arrmy, but its password was not changed: ${reason}` : 'made by Arrmy',
    }
  })
}
