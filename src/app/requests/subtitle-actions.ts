'use server'

import { refresh } from 'next/cache'
import { requireAccount } from '../../lib/auth/session.ts'
import { askForSubtitles } from '../../lib/requests/subtitles.ts'
import { positiveId } from './view.ts'

export async function askSubtitlesAction(_previous: string | undefined, form: FormData): Promise<string | undefined> {
  const account = await requireAccount()
  const id = positiveId(form.get('id'))
  if (id === null) return 'That Request is not known.'
  let said: string
  try {
    said = await askForSubtitles(account, id, form.get('language'))
  } catch (error) {
    console.error(`[subtitles] ${(error as Error).message}`)
    return 'Subtitles cannot be asked for right now. Try again in a few minutes.'
  }
  refresh()
  return said
}
