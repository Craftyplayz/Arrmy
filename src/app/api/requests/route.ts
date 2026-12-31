import { accountOrRefusal } from '../../../lib/auth/session.ts'
import { listRequests } from '../../../lib/requests/index.ts'
import { requestFor } from '../../requests/view.ts'

/** Only the Admin gets the reason a Request is Stuck. */
export async function GET(request: Request) {
  const account = await accountOrRefusal(request)
  if (account instanceof Response) return account
  return Response.json(listRequests().map(requestFor(account.role === 'admin')), { headers: { 'Cache-Control': 'no-store' } })
}
