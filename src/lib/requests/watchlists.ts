// Watchlists: what an account adds to a linked list is requested in its name. Read hourly.
import type { Account } from '../accounts.ts'
import { type List, plexFeedList, plexOwnList, ReadError, traktList } from '../apps/watchlists.ts'
import { audit } from '../audit.ts'
import { db } from '../db.ts'
import { env } from '../env.ts'
import { externalId } from '../tmdb.ts'
import { createRequest } from './actions.ts'
import { shared } from './store.ts'
import { plexFeedId, type Source, traktSlug } from './watchlistrules.ts'

type Link = { id: number; account_id: number; source: Source; ref: string; baselined: number }

const LINK_READ_GAP = 5 * 60_000
const NAME = { trakt: 'Trakt', plex: 'Plex', 'plex-own': 'Plex' } as const

/** Which kinds of list this server and this account can link. */
export const offered = (account: Account): Record<Source, boolean> =>
  ({ trakt: !!env.TRAKT_CLIENT_ID, plex: true, 'plex-own': account.role === 'admin' && !!env.PLEX_TOKEN })

export type WatchlistState = { source: Source; ref: string; baselined: number; readAt: number | null; error: string | null; requested: number }

/** The account's own links. A Plex feed's id is left out. */
export const watchlistsOf = (account: Account): WatchlistState[] => db().prepare(`SELECT source, iif(source = 'trakt', ref, '') AS ref, baselined, read_at AS readAt, error,
  (SELECT count(*) FROM watchlist_items WHERE watchlist_id = w.id AND requested = 1) AS requested FROM watchlists w WHERE account_id = ?`)
  .all(account.id).map((w) => ({ ...w })) as WatchlistState[]

/** input: what was typed into the form. Returns what is wrong with it, or undefined. */
export function linkWatchlist(account: Account, source: Source, input: unknown): string | undefined {
  if (!offered(account)[source]) return 'That watchlist cannot be linked.'
  const ref = source === 'trakt' ? traktSlug(input) : source === 'plex' ? plexFeedId(input) : ''
  if (ref === null) return source === 'trakt' ? 'That is not a Trakt username or profile address.' : 'That is not a Plex watchlist RSS link. It starts with https://rss.plex.tv/'
  // saved again unchanged: what was seen stays
  if (db().prepare('SELECT 1 FROM watchlists WHERE account_id = ? AND source = ? AND ref = ?').get(account.id, source, ref)) return
  db().prepare('DELETE FROM watchlists WHERE account_id = ? AND source = ?').run(account.id, source)
  db().prepare('INSERT INTO watchlists (account_id, source, ref) VALUES (?, ?, ?)').run(account.id, source, ref)
  audit(account.username, 'Watchlist linked', { source })
  // read soon: what is added before the first read counts as having been there. Not sooner than this after the last
  // round, so saving again and again does not use up Trakt's rate limit
  const state = shared()
  state.watchlistsAt = Math.max(Date.now(), state.watchlistsRanAt + LINK_READ_GAP)
}

export function unlinkWatchlist(account: Account, source: Source): void {
  const { changes } = db().prepare('DELETE FROM watchlists WHERE account_id = ? AND source = ?').run(account.id, source)
  if (changes) audit(account.username, 'Watchlist unlinked', { source })
}

function plainWords(source: Source, error: unknown): string {
  const status = error instanceof ReadError ? error.status : -1
  if (status === 429) return `${NAME[source]} is limiting how often it is read. It is tried again in an hour.`
  if ([401, 403, 404].includes(status)) {
    if (source === 'trakt') return 'Trakt does not show this watchlist. Check the username, and that the watchlist is public.'
    if (source === 'plex') return 'Plex no longer answers for this link. Copy the RSS link from Plex again.'
    return 'Plex refused to show the watchlist. Check PLEX_TOKEN.'
  }
  return `The watchlist could not be read (${error instanceof ReadError ? error.message : 'something went wrong'}). It is tried again in an hour.`
}

export async function syncWatchlists(): Promise<void> {
  const state = shared()
  if (state.readingWatchlists) return
  state.readingWatchlists = true
  state.watchlistsRanAt = Date.now()
  try {
    let traktBusy = false
    for (const link of db().prepare('SELECT * FROM watchlists ORDER BY id').all() as Link[]) {
      if (link.source === 'trakt' ? !env.TRAKT_CLIENT_ID || traktBusy : link.source === 'plex-own' && !env.PLEX_TOKEN) continue
      try {
        await sync(link)
        db().prepare('UPDATE watchlists SET read_at = ?, error = NULL WHERE id = ?').run(Date.now(), link.id)
      } catch (error) {
        if (link.source === 'trakt' && error instanceof ReadError && error.status === 429) traktBusy = true
        const words = plainWords(link.source, error)
        db().prepare('UPDATE watchlists SET error = ? WHERE id = ?').run(words, link.id)
        console.error(`[watchlists] ${link.source} of account ${link.account_id}: ${words}`)
      }
    }
  } finally {
    state.readingWatchlists = false
  }
}

/** The link's account, while the link still stands: it may be unlinked, or the account deleted, while we wait. */
const ownerOf = (link: Link) => db().prepare('SELECT a.id, a.username, a.role FROM watchlists w JOIN accounts a ON a.id = w.account_id WHERE w.id = ?')
  .get(link.id) as Account | undefined

async function sync(link: Link): Promise<void> {
  // the owner's token reads for the Admin alone
  if (link.source === 'plex-own' && ownerOf(link)?.role !== 'admin') return
  const list: List = await (link.source === 'trakt' ? traktList(link.ref) : link.source === 'plex' ? plexFeedList(link.ref) : plexOwnList())
  // an empty answer changes nothing, and is no first read
  if (!list.count) return
  // shortcut: an entry with no id that can be found is not remembered, so it is requested if one appears later; remember the raw guids if that happens
  const titles = []
  for (const { mediaType, ids } of list.entries) {
    const id = await externalId(mediaType, ids)
    if (id) titles.push({ mediaType, id })
  }
  const seen = db().prepare('SELECT 1 FROM watchlist_items WHERE watchlist_id = ? AND media_type = ? AND external_id = ?')
  const remember = db().prepare('INSERT OR IGNORE INTO watchlist_items (watchlist_id, media_type, external_id, seen_at, requested) VALUES (?, ?, ?, ?, ?)')
  const exists = db().prepare("SELECT 1 FROM requests WHERE media_type = ? AND scope = 'title' AND external_id = ?")
  for (const { mediaType, id } of titles) {
    if (seen.get(link.id, mediaType, id)) continue
    const account = ownerOf(link)
    if (!account) return
    let requested = 0
    // a title with a Request is left as it is: asking for a show again would add the seasons someone left out
    if (link.baselined && !exists.get(mediaType, id)) {
      try {
        // the seasons the title page has ticked: all of them, and new ones
        await createRequest(account, mediaType === 'movie' ? { mediaType, tmdbId: id } : { mediaType, tvdbId: id, follow: true })
        requested = 1
      } catch {
        continue // not remembered, so the next read asks again
      }
      if (!ownerOf(link)) return
    }
    remember.run(link.id, mediaType, id, Date.now(), requested)
  }
  if (!link.baselined) db().prepare('UPDATE watchlists SET baselined = 1 WHERE id = ?').run(link.id)
}
