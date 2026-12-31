'use server'

import { refresh } from 'next/cache'
import { createRequester, deleteRequester, listAccounts, resetPassword } from '../../../lib/accounts.ts'
import { requireAdmin } from '../../../lib/auth/session.ts'
import { shareAccount } from '../../../lib/shared-accounts/index.ts'

const text = (form: FormData, name: string) => String(form.get(name) ?? '')

export async function createAction(_previous: string | undefined, form: FormData) {
  const admin = await requireAdmin()
  const username = text(form, 'username').trim(), password = text(form, 'password')
  const problem = await createRequester(admin.username, username, password)
  if (problem) return problem
  const account = listAccounts().find((a) => a.username === username)
  const shared = account && await shareAccount(admin.username, account, password)
  refresh()
  return `Account created. ${shared ?? ''}`
}

export async function resetAction(_previous: string | undefined, form: FormData) {
  const admin = await requireAdmin()
  const id = Number(form.get('id')), password = text(form, 'password')
  const problem = await resetPassword(admin.username, id, password)
  if (problem) return problem
  const account = listAccounts().find((a) => a.id === id)
  const shared = account && await shareAccount(admin.username, account, password)
  refresh()
  return `Password changed. ${shared ?? ''}`
}

export async function deleteAction(_previous: string | undefined, form: FormData) {
  const admin = await requireAdmin()
  const problem = deleteRequester(admin.username, Number(form.get('id')))
  refresh()
  return problem
}
