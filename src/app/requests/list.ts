import type { Account } from '../../lib/accounts.ts'
import { shown } from '../../lib/img.ts'
import { getRequest, listRequests, type RequestRow, stepTimes } from '../../lib/requests/index.ts'
import type { LogStep } from '../../lib/requests/rules.ts'
import { requestFor } from './view.ts'

export type ListedRequest = RequestRow & { steps: Pick<LogStep, 'kind' | 'startedAt'>[]; /** The poster 342 px wide, where there is a larger one too. */ small?: string }

/** The Requests page's list as this account may see it. Steps only while a Request is on its way: they draw its four stages. id: only that Request. */
export const requestList = (account: Account, id?: number): ListedRequest[] =>
  (id === undefined ? listRequests() : [getRequest(id)].filter((r) => r !== null)).map(requestFor(account.role === 'admin')).map((r) => {
    // on its way: an 88 px card. Available: a shelf of posters 132 to 205 px wide, so the 342 px one does for most screens
    const shelf = r.status === 'available' && !r.stuckReason, small = shelf ? shown(r.poster, 'card') : null, poster = shown(r.poster, shelf ? 'poster' : 'thumb')
    // TheTVDB's larger one is 680 px and half a megabyte: never for this shelf
    const tvdb = r.poster?.startsWith('https://artworks.thetvdb.com/')
    return {
      ...r, poster: tvdb && shelf ? small : poster, ...(small && small !== poster && !tvdb && { small }),
      steps: r.status === 'available' ? [] : stepTimes(r.id),
    }
  })
