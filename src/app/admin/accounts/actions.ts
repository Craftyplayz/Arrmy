'use server'

import { refresh } from 'next/cache'
import { createRequester, deleteRequester, listAccounts, resetPassword, setPlaysAs } from '../../../lib/accounts.ts'
import { requireAdmin } from '../../../lib/auth/session.ts'
import { shareAccount, unshareAccount } from '../../../lib/shared-accounts/index.ts'
import { emailProblem, invitePlex } from '../../../lib/shared-accounts/plex.ts'

const text = (form: FormData, name: string) => String(form.get(name) ?? '')

export async function createAction(_previous: string | undefined, form: FormData) {
  const admin = await requireAdmin()
  const username = text(form, 'username').trim(), password = text(form, 'password'), email = text(form, 'email').trim()
  // checked first, so a mistyped email does not leave an account made without its invite
  const problem = (email && emailProblem(email)) || await createRequester(admin.username, username, password)
  if (problem) return problem
  const account = listAccounts().find((a) => a.username === username)
  const shared = account && await shareAccount(admin.username, account, password)
  const plex = account && email ? await invitePlex(admin.username, account, email) : ''
  refresh()
  return `Account created. ${shared ?? ''} ${plex}`.trim()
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
  const id = Number(form.get('id'))
  const account = listAccounts().find((a) => a.id === id && a.role === 'requester')
  if (!account) return 'That account no longer exists.'
  // first: the rows that say which users Arrmy made go with the account. An app that fails does not keep the account.
  const shared = await unshareAccount(admin.username, account)
  const problem = deleteRequester(admin.username, id)
  refresh()
  return problem ?? `Account deleted. ${shared}`
}

export async function playsAsAction(_previous: string | undefined, form: FormData) {
  const admin = await requireAdmin()
  const problem = await setPlaysAs(admin.username, Number(form.get('id')), text(form, 'name'))
  refresh()
  return problem
}

export async function plexInviteAction(_previous: string | undefined, form: FormData) {
  const admin = await requireAdmin()
  const id = Number(form.get('id')), email = text(form, 'email').trim()
  const problem = emailProblem(email)
  if (problem) return problem
  const account = listAccounts().find((a) => a.id === id && a.role === 'requester')
  if (!account) return 'That account no longer exists.'
  const outcome = await invitePlex(admin.username, account, email)
  refresh()
  return outcome
}
