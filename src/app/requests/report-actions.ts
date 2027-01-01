'use server'

import { refresh } from 'next/cache'
import { requireAccount, requireAdmin } from '../../lib/auth/session.ts'
import { audit } from '../../lib/audit.ts'
import { listProblems, setProblemStatus } from '../../lib/problems.ts'
import { report } from '../../lib/requests/report.ts'
import { logMoment } from '../../lib/requests/store.ts'
import { positiveId } from './view.ts'

export async function reportAction(_previous: string | undefined, form: FormData): Promise<string | undefined> {
  const account = await requireAccount()
  const id = positiveId(form.get('id'))
  if (id === null) return 'That Request is not known.'
  let fresh
  try {
    fresh = report(account, id, form.get('choice'), form.get('season'), form.get('episode'))
  } catch (error) {
    return (error as Error).message
  }
  refresh()
  return fresh ? 'Reported. It is on the Admin\'s page now.' : 'That fault is already reported for this title.'
}

export async function resolveProblemAction(_previous: string | undefined, form: FormData): Promise<string | undefined> {
  const admin = await requireAdmin()
  const id = positiveId(form.get('id'))
  const problem = listProblems().find((p) => p.id === id)
  if (!problem) return 'That Problem is not open.'
  setProblemStatus(problem.id, 'resolved')
  audit(admin.username, 'Marked a Problem as resolved', { problem: problem.id, kind: problem.kind, request: problem.requestId })
  if (problem.requestId !== null && problem.kind.startsWith('reported:')) logMoment(problem.requestId, 'admin', 'The Admin marked the reported fault as resolved')
  refresh()
}
