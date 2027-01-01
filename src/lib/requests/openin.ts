// Keeps what the Media Server knows each Available Request and book by, for its "Open in" link. One pass for those that
// just became Available and for those from before: newest first, a few a round.
import { audiobooks } from '../apps/audiobookshelf.ts'
import { plexHas } from '../apps/plex.ts'
import { kavitaSeries } from '../books/kavita.ts'
import { db } from '../db.ts'
import { env } from '../env.ts'
import { audiobookOf } from './books.ts'
import { filesOf, readMedia } from './media.ts'
import { attempt, type BookRow, type RequestDbRow, updateBook, updateRequest } from './store.ts'

const A_ROUND = 3
const MAX_MISSES = 3
const AGAIN_AFTER = 3_600_000
// shortcut: counted in memory, so a restart looks again for what was not found; keep it in the database if that is ever slow
const tried = new Map<string, { misses: number; next: number }>()

const due = <T extends { id: number }>(kind: string, rows: T[]) => rows.filter((r) => {
  const t = tried.get(`${kind} ${r.id}`)
  return !t || (t.misses < MAX_MISSES && t.next <= Date.now())
})

/** An app that does not answer is not a miss: it is asked again an hour later, for as long as it takes. */
async function find(key: string, look: () => Promise<string | null | undefined>, keep: (shownAs: string) => void) {
  const t = { misses: tried.get(key)?.misses ?? 0, next: Date.now() + AGAIN_AFTER }
  tried.set(key, t)
  await attempt(`Open in link for ${key}`, async () => {
    const shownAs = await look()
    if (shownAs) keep(shownAs)
    else t.misses++
  })
}

export async function fillShownAs(): Promise<void> {
  const requests = env.PLEX_TOKEN ? due('request', db().prepare(`SELECT * FROM requests WHERE media_type IN ('movie', 'tv', 'music')
    AND available_at IS NOT NULL AND shown_as IS NULL AND removing = 0 ORDER BY available_at DESC`).all() as RequestDbRow[]).slice(0, A_ROUND) : []
  for (const r of requests) {
    await find(`request ${r.id}`, async () => {
      const media = await readMedia(r)
      return media && plexHas(r.media_type as 'movie' | 'tv' | 'music', r.external_id, await filesOf(r, media))
    }, (shown_as) => updateRequest(r.id, { shown_as }))
  }

  const books = due('book', db().prepare(`SELECT b.*, r.media_type FROM request_books b JOIN requests r ON r.id = b.request_id
    WHERE b.available_at IS NOT NULL AND b.shown_as IS NULL AND r.removing = 0 ORDER BY b.available_at DESC`).all() as (BookRow & { media_type: string })[]).slice(0, A_ROUND)
  let shelf: ReturnType<typeof audiobooks> | undefined
  for (const b of books) {
    await find(`book ${b.id}`, async () => (b.media_type === 'ebook' ? kavitaSeries(b) : audiobookOf(await (shelf ??= audiobooks()), b, true)?.id),
      (shown_as) => updateBook(b.id, { shown_as }))
  }
}
