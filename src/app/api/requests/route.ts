import { accountOrRefusal } from '../../../lib/auth/session.ts'
import { requestList } from '../../requests/list.ts'

/** Only the Admin gets the reason a Request is Stuck. */
export async function GET(request: Request) {
  const account = await accountOrRefusal(request)
  if (account instanceof Response) return account
  return Response.json(requestList(account), { headers: { 'Cache-Control': 'no-store' } })
}
