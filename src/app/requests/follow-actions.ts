'use server'

import { refresh } from 'next/cache'
import { requireAdmin } from '../../lib/auth/session.ts'
import { stopFollowing } from '../../lib/requests/index.ts'
import { positiveId } from './view.ts'

export async function stopFollowingAction(_previous: string | undefined, form: FormData): Promise<string | undefined> {
  const admin = await requireAdmin()
  const id = positiveId(form.get('id'))
  if (id === null) return 'That Request is not known.'
  try {
    await stopFollowing(admin, id)
  } catch (error) {
    return (error as Error).message
  }
  refresh()
}
