'use server'

import { refresh } from 'next/cache'
import { requireAdmin } from '../../../lib/auth/session.ts'
import { applyChapters, applyCover } from '../../../lib/requests/shelf.ts'
import { positiveId } from '../../requests/view.ts'

async function apply(form: FormData, write: (admin: Awaited<ReturnType<typeof requireAdmin>>, id: number) => Promise<void>) {
  const admin = await requireAdmin()
  const id = positiveId(form.get('book'))
  if (id === null) return 'That book is not known.'
  try {
    await write(admin, id)
  } catch (error) {
    return (error as Error).message
  }
  refresh()
}

export async function setCoverAction(_previous: string | undefined, form: FormData): Promise<string | undefined> {
  return apply(form, (admin, id) => applyCover(admin, id, String(form.get('url'))))
}

export async function setChaptersAction(_previous: string | undefined, form: FormData): Promise<string | undefined> {
  return apply(form, applyChapters)
}
