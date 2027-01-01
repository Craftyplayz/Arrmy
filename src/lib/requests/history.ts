// Watch history: Tautulli records who watched what; Arrmy keeps the plays and matches them to Requests.
import { tautulliGuids, tautulliHistory } from '../apps/tautulli.ts'
import type { Account } from '../accounts.ts'
import { db } from '../db.ts'
import { env } from '../env.ts'

const DAY = 24 * 60 * 60_000

export async function syncHistory(): Promise<void> {
  if (!env.TAUTULLI_API_KEY) return
  const newest = db().prepare('SELECT max(watched_at) AS at FROM plays').get()!.at as number | null
  // Tautulli filters by the day a play started, and one paused for long is recorded late: read two days again
  const rows = await tautulliHistory(newest ? new Date(newest - 2 * DAY).toISOString().slice(0, 10) : undefined)
  const add = db().prepare(`INSERT OR IGNORE INTO plays (row_id, who, media_type, rating_key, season, episode, watched_at, complete)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
  // oldest first, so a stop in the middle leaves nothing older than the newest stored play unread
  // one commit, not one per play; COMMIT also after a failure, which keeps what was stored
  db().exec('BEGIN IMMEDIATE')
  try {
    for (const p of rows.reverse()) {
      const tv = p.media_type === 'episode'
      if (!p.row_id || p.live || (!tv && p.media_type !== 'movie')) continue
      const key = tv ? p.grandparent_rating_key : p.rating_key
      if (!key) continue
      add.run(p.row_id, p.friendly_name || p.user, tv ? 'tv' : 'movie', key, tv ? Number(p.parent_media_index) : null, tv ? Number(p.media_index) : null,
        (p.stopped || p.date) * 1000, Number(p.watched_status === 1))
    }
  } finally {
    db().exec('COMMIT')
  }
  await identify()
  // a join, so a play of a title without a Request is not rewritten (and its index entry with it) every hour
  db().prepare(`UPDATE plays SET request_id = r.id FROM requests r
    WHERE r.media_type = plays.media_type AND r.external_id = plays.external_id AND plays.request_id IS NULL AND plays.external_id > 0`).run()
}

/** Gives plays their TMDB or TVDB id, asking Tautulli once per title. A title it names no id for is asked again for a week. */
async function identify(): Promise<void> {
  const known = () => db().prepare(`UPDATE plays SET external_id = ifnull((SELECT p.external_id FROM plays p
    WHERE p.media_type = plays.media_type AND p.rating_key = plays.rating_key AND p.external_id > 0), external_id) WHERE ifnull(external_id, 0) = 0`).run()
  known()
  const titles = db().prepare('SELECT DISTINCT media_type, rating_key FROM plays WHERE external_id IS NULL OR (external_id = 0 AND watched_at > ?)')
    .all(Date.now() - 7 * DAY) as { media_type: 'movie' | 'tv'; rating_key: number }[]
  const name = db().prepare('UPDATE plays SET external_id = ? WHERE media_type = ? AND rating_key = ? AND ifnull(external_id, 0) = 0')
  for (const { media_type, rating_key } of titles) {
    const source = media_type === 'movie' ? 'tmdb://' : 'tvdb://'
    const id = Number((await tautulliGuids(rating_key)).find((g) => g.startsWith(source))?.slice(source.length)) || 0
    name.run(id, media_type, rating_key)
  }
}

export type Watcher = { who: string; last: number; episodes: number; complete: number }

/** Who has watched a Request, latest first. The Admin's alone. */
export const watchedBy = (requestId: number, account: Account): Watcher[] => account.role !== 'admin' ? [] :
  db().prepare(`SELECT who, max(watched_at) AS last, count(DISTINCT season || 'x' || episode) AS episodes, max(complete) AS complete
    FROM plays WHERE request_id = ? GROUP BY who ORDER BY last DESC`).all(requestId).map((w) => ({ ...w })) as Watcher[]

/** Whether any play was ever recorded: until then "never watched" would be a guess. */
export const hasHistory = () => !!db().prepare('SELECT 1 FROM plays LIMIT 1').get()

export const lastWatched = (mediaType: 'movie' | 'tv', externalId: number) =>
  db().prepare('SELECT max(watched_at) AS at FROM plays WHERE media_type = ? AND external_id = ?').get(mediaType, externalId)!.at as number | null
