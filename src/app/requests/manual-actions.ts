'use server'

import { refresh } from 'next/cache'
import { requireAdmin } from '../../lib/auth/session.ts'
import { addMagnet } from '../../lib/manual/index.ts'
import { positiveId } from './view.ts'

/** The Admin's alone, so the apps' own error text may be shown. */
export async function addMagnetAction(_previous: string | undefined, form: FormData): Promise<string | undefined> {
  const admin = await requireAdmin()
  const id = positiveId(form.get('id')), link = form.get('magnet')
  if (id === null || typeof link !== 'string') return 'That Request is not known.'
  let done: string
  try {
    done = await addMagnet(admin, id, link, positiveId(form.get('book')))
  } catch (error) {
    return (error as Error).message
  }
  refresh()
  return done
}
