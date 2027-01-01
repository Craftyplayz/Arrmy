'use server'

import { requireAccount } from '../../lib/auth/session.ts'
import { byGenre, byStudio, tagged } from '../../lib/tmdb.ts'
import { Cards } from './Cards.tsx'

/** One more page of a genre's or a studio's titles, as cards. Null: it cannot be had. */
export async function moreCards(type: string, genre: number, page: number) {
  await requireAccount()
  if ((type !== 'movie' && type !== 'tv' && type !== 'studio') || !Number.isInteger(genre) || !Number.isInteger(page) || page < 2) return null
  const found = await (type === 'studio' ? byStudio(genre, page) : byGenre(type, genre, page)).catch(() => null)
  return found ? { cards: <Cards items={tagged(found.items)} />, more: found.more } : null
}
