import { accountOrRefusal } from '../../../lib/auth/session.ts'
import { listRequests } from '../../../lib/requests/index.ts'
import { safeRequest } from '../../requests/view.ts'

/** The same for a Requester and the Admin: nothing here is the Admin's alone. */
export async function GET(request: Request) {
  const account = await accountOrRefusal(request)
  if (account instanceof Response) return account
  return Response.json(listRequests().map(safeRequest), { headers: { 'Cache-Control': 'no-store' } })
}
