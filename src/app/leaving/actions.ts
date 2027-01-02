'use server'

import { refresh } from 'next/cache'
import { keepRequest } from '../../lib/requests/index.ts'
import { positiveId } from '../requests/view.ts'
import { leavingViewer } from './viewer.ts'

export async function keepAction(_previous: string | undefined, form: FormData): Promise<string | undefined> {
  const account = await leavingViewer()
  const id = positiveId(form.get('id'))
  if (id === null || !keepRequest(account, id)) return 'That title cannot be kept.'
  refresh()
}
