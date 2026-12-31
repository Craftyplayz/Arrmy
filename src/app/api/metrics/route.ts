import { timingSafeEqual } from 'node:crypto'
import { clientOf } from '../../../lib/auth/rules.ts'
import { metricsText, metricsToken } from '../../../lib/metrics/index.ts'

/** Prometheus' scrape. No session: the bearer token, made from SESSION_SECRET, is what lets it in. */
export async function GET(request: Request) {
  // Prometheus calls from inside the stack: through the tunnel this does not exist, whatever the token
  if (clientOf(request.headers).tunnel) return Response.json({ error: 'Not found' }, { status: 404 })
  const given = Buffer.from(request.headers.get('authorization') ?? '')
  const expected = Buffer.from(`Bearer ${metricsToken()}`)
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return Response.json({ error: 'Wrong token' }, { status: 401 })
  return new Response(await metricsText(), { headers: { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8' } })
}
