'use server'

import { refresh } from 'next/cache'
import { requireAccount } from '../../lib/auth/session.ts'
import { createRequest } from '../../lib/requests/index.ts'
import { collection, hasKey, requestedWords, tagged } from '../../lib/tmdb.ts'
import { positiveId } from './view.ts'

const NOT_NOW = 'The collection cannot be requested right now. Try again in a few minutes.'

/** One Request for each film of the collection that has none. Only the collection's id is taken from the form. */
export async function requestCollectionAction(_previous: string | undefined, form: FormData): Promise<string | undefined> {
  const account = await requireAccount()
  const id = positiveId(form.get('collection'))
  if (id === null || !hasKey()) return NOT_NOW
  const found = await collection(id).catch((error) => {
    console.error(`[pages] ${(error as Error).message}`)
    return undefined
  })
  if (!found) return NOT_NOW
  let done = 0, failed = 0
  // one at a time, not to flood Radarr
  for (const film of tagged(found.films).filter((f) => !f.request)) {
    try {
      await createRequest(account, { mediaType: 'movie', tmdbId: film.id })
      done++
    } catch (error) {
      console.error(`[requests] ${(error as Error).message}`)
      failed++
    }
  }
  refresh()
  return requestedWords(done, failed)
}
