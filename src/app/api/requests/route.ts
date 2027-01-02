import { createHash } from 'node:crypto'
import { accountOrRefusal } from '../../../lib/auth/session.ts'
import { requestList } from '../../requests/list.ts'

/** Only the Admin gets the reason a Request is Stuck. */
export async function GET(request: Request) {
  const account = await accountOrRefusal(request)
  if (account instanceof Response) return account
  const id = new URL(request.url).searchParams.get('id')
  const body = JSON.stringify(requestList(account, id === null ? undefined : Number(id)))
  // the page asks every 5 seconds and the answer is mostly the same one: then only a 304 crosses the line
  const headers = { 'Cache-Control': 'no-store', ETag: `"${createHash('sha1').update(body).digest('base64')}"` }
  // Cloudflare marks the tag weak (W/) when it compresses the answer, and the browser sends it back that way
  if (request.headers.get('if-none-match')?.replace(/^W\//, '') === headers.ETag) return new Response(null, { status: 304, headers })
  return new Response(body, { headers: { ...headers, 'Content-Type': 'application/json' } })
}
