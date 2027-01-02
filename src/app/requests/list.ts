import type { Account } from '../../lib/accounts.ts'
import { shown } from '../../lib/img.ts'
import { listRequests, requestLog, type RequestRow } from '../../lib/requests/index.ts'
import type { LogStep } from '../../lib/requests/rules.ts'
import { requestFor } from './view.ts'

export type ListedRequest = RequestRow & { steps: Pick<LogStep, 'kind' | 'startedAt'>[] }

/** The Requests page's list as this account may see it. Steps only while a Request is on its way: they draw its four stages. */
export const requestList = (account: Account): ListedRequest[] =>
  listRequests().map(requestFor(account.role === 'admin')).map((r) => ({
    ...r, poster: shown(r.poster),
    steps: r.status === 'available' ? [] : requestLog(r.id, account).map(({ kind, startedAt }) => ({ kind, startedAt })),
  }))
