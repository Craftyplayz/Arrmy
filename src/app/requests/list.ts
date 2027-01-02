import type { Account } from '../../lib/accounts.ts'
import { shown } from '../../lib/img.ts'
import { getRequest, listRequests, type RequestRow, stepTimes } from '../../lib/requests/index.ts'
import type { LogStep } from '../../lib/requests/rules.ts'
import { requestFor } from './view.ts'

export type ListedRequest = RequestRow & { steps: Pick<LogStep, 'kind' | 'startedAt'>[] }

/** The Requests page's list as this account may see it. Steps only while a Request is on its way: they draw its four stages. id: only that Request. */
export const requestList = (account: Account, id?: number): ListedRequest[] =>
  (id === undefined ? listRequests() : [getRequest(id)].filter((r) => r !== null)).map(requestFor(account.role === 'admin')).map((r) => ({
    ...r, poster: shown(r.poster, r.status === 'available' && !r.stuckReason ? 'poster' : 'thumb'), // on its way: an 88 px card
    steps: r.status === 'available' ? [] : stepTimes(r.id),
  }))
