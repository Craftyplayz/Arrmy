'use server'

import { redirect } from 'next/navigation'
import { endSession, startSession } from '../../lib/auth/session.ts'

export async function signInAction(_previous: string | undefined, form: FormData): Promise<string | undefined> {
  const problem = await startSession(String(form.get('username') ?? ''), String(form.get('password') ?? ''))
  if (problem) return problem
  redirect('/')
}

export async function signOutAction() {
  await endSession()
  redirect('/sign-in')
}
