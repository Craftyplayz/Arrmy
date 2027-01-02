import { accountOrRefusal } from '../../../lib/auth/session.ts'
import { suggest } from '../../../lib/requests/index.ts'
import { searchType } from '../../requests/view.ts'

export async function GET(request: Request) {
  const account = await accountOrRefusal(request)
  if (account instanceof Response) return account
  const query = new URL(request.url).searchParams
  return Response.json(await suggest(query.get('q') ?? '', searchType(query.get('type'))), { headers: { 'Cache-Control': 'private, max-age=60' } })
}
