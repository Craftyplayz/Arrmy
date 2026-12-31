'use server'

import { refresh } from 'next/cache'
import { createRequester, deleteRequester, resetPassword } from '../../../lib/accounts.ts'
import { requireAdmin } from '../../../lib/auth/session.ts'

const text = (form: FormData, name: string) => String(form.get(name) ?? '')

export async function createAction(_previous: string | undefined, form: FormData) {
  const admin = await requireAdmin()
  const problem = await createRequester(admin.username, text(form, 'username').trim(), text(form, 'password'))
  refresh()
  return problem
}

export async function resetAction(_previous: string | undefined, form: FormData) {
  const admin = await requireAdmin()
  return (await resetPassword(admin.username, Number(form.get('id')), text(form, 'password'))) ?? 'Password changed.'
}

export async function deleteAction(_previous: string | undefined, form: FormData) {
  const admin = await requireAdmin()
  const problem = deleteRequester(admin.username, Number(form.get('id')))
  refresh()
  return problem
}
