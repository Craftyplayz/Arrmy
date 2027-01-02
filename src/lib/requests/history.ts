// Watch history: Tautulli records who watched what; Arrmy keeps the plays and matches them to Requests.
import { tautulliGuids, tautulliHistory } from '../apps/tautulli.ts'
import type { Account } from '../accounts.ts'
import { db } from '../db.ts'
import { env } from '../env.ts'
import { readEpisodes } from './media.ts'
import { finishedNewest } from './rules.ts'
import { attempt, logMoment, type RequestDbRow, seasonsOf } from './store.ts'

const DAY = 24 * 60 * 60_000

export async function syncHistory(): Promise<void> {
  if (!env.TAUTULLI_API_KEY) return
  const newest = db().prepare('SELECT max(watched_at) AS at FROM plays').get()!.at as number | null
  // plays stored before their length was kept: read everything once more
  const unread = !!db().prepare('SELECT 1 FROM plays WHERE seconds IS NULL LIMIT 1').get()
  // Tautulli filters by the day a play started, and one paused for long is recorded late: read two days again
  const rows = await tautulliHistory(newest && !unread ? new Date(newest - 2 * DAY).toISOString().slice(0, 10) : undefined)
  const add = db().prepare(`INSERT INTO plays (row_id, who, media_type, rating_key, season, episode, watched_at, complete, seconds)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (row_id) DO UPDATE SET seconds = excluded.seconds WHERE seconds IS NULL`)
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
        (p.stopped || p.date) * 1000, Number(p.watched_status === 1), Number(p.play_duration) || 0)
    }
    // what Tautulli no longer has stays without a length, and is not asked for again
    if (unread) db().exec('UPDATE plays SET seconds = 0 WHERE seconds IS NULL')
  } finally {
    db().exec('COMMIT')
  }
  await identify()
  // a join, so a play of a title without a Request is not rewritten (and its index entry with it) every hour
  db().prepare(`UPDATE plays SET request_id = r.id FROM requests r
    WHERE r.media_type = plays.media_type AND r.external_id = plays.external_id AND plays.request_id IS NULL AND plays.external_id > 0`).run()
  await followFinished(newest ? newest - 2 * DAY : 0)
}

/** Turns follow on for a show whose newest requested season someone finished. Only from 0: -1 is the Admin's stop. */
async function followFinished(since: number): Promise<void> {
  const shows = db().prepare("SELECT * FROM requests WHERE media_type = 'tv' AND follow = 0 AND removing = 0 AND app_id IS NOT NULL").all() as RequestDbRow[]
  for (const r of shows) {
    const seasons = seasonsOf(r) ?? [], newest = Math.max(0, ...seasons)
    const plays = db().prepare('SELECT season, episode, complete FROM plays WHERE request_id = ? AND season = ? AND complete = 1 AND watched_at >= ?')
      .all(r.id, newest, since) as { season: number; episode: number; complete: number }[]
    if (!newest || !plays.length) continue
    // Sonarr being down must not fail the sync.
    // shortcut: tried again only while the play is in the two days read again, and Sonarr is asked each round for a season not yet finished; remember the plays that were judged once either costs something.
    await attempt(`following request ${r.id}`, async () => {
      if (!finishedNewest(plays, seasons, await readEpisodes(r.app_id!), Date.now())) return
      // the Admin may have stopped it, or be removing it, while Sonarr answered
      const { changes } = db().prepare('UPDATE requests SET follow = 1 WHERE id = ? AND follow = 0 AND removing = 0').run(r.id)
      if (changes) logMoment(r.id, 'requested', `Someone finished season ${newest}, so new seasons are added from now on`)
    })
  }
}

/** Gives plays their TMDB or TVDB id, asking Tautulli once per title. A title it names no id for is asked again for a week. */
async function identify(): Promise<void> {
  const known = () => db().prepare(`UPDATE plays SET external_id = ifnull((SELECT p.external_id FROM plays p
    WHERE p.media_type = plays.media_type AND p.rating_key = plays.rating_key AND p.external_id > 0), external_id) WHERE ifnull(external_id, 0) = 0
    AND EXISTS (SELECT 1 FROM plays p WHERE p.media_type = plays.media_type AND p.rating_key = plays.rating_key AND p.external_id > 0)`).run() // or every unknown play is written again, unchanged, each round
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
