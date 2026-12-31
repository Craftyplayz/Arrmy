'use server'

import { refresh } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireAccount, requireAdmin } from '../../lib/auth/session.ts'
import { createRequest, removeRequest, searchAgain, tryAnotherRelease } from '../../lib/requests/index.ts'
import { positiveId, requestInput } from './view.ts'

const UNKNOWN = 'That Request is not known.'

export async function requestAction(_previous: string | undefined, form: FormData): Promise<string | undefined> {
  const account = await requireAccount()
  const input = requestInput(form)
  if (!input) return 'That cannot be requested.'
  let request
  try {
    // its errors are plain words meant for anyone
    request = await createRequest(account, input)
  } catch (error) {
    return (error as Error).message
  }
  // the page to choose a narrator on stays open for a book that is requested already, so it would not lead there by itself
  if (form.has('choosing')) redirect(`/requests/${request.id}`)
  refresh()
  return 'Requested.'
}

// The rest is the Admin's alone, so the apps' own error text may be shown.

async function fix(form: FormData, work: typeof searchAgain, done: string) {
  const admin = await requireAdmin()
  const id = positiveId(form.get('id'))
  if (id === null) return UNKNOWN
  try {
    await work(admin, id)
  } catch (error) {
    return (error as Error).message
  }
  refresh()
  return done
}

export async function searchAgainAction(_previous: string | undefined, form: FormData) {
  await requireAdmin()
  return fix(form, searchAgain, 'Searching again.')
}

export async function tryAnotherReleaseAction(_previous: string | undefined, form: FormData) {
  await requireAdmin()
  return fix(form, tryAnotherRelease, 'Looking for another release.')
}

export async function removeAction(_previous: string | undefined, form: FormData): Promise<string | undefined> {
  const admin = await requireAdmin()
  const id = positiveId(form.get('id'))
  if (id === null) return UNKNOWN
  if (form.get('confirm') !== 'yes') return 'Tick the box to confirm.'
  try {
    await removeRequest(admin, id)
  } catch (error) {
    return (error as Error).message
  }
  redirect('/requests')
}
