import { timingSafeEqual } from 'node:crypto'
import { hookToken } from '../../../../lib/apps/hookToken.ts'
import { clientOf } from '../../../../lib/auth/rules.ts'
import { appEvent } from '../../../../lib/requests/loop.ts'
import { smallBody } from '../../../../lib/smallBody.ts'

/** Radarr's and Sonarr's webhook. No session: the token in the URL, made from SESSION_SECRET, is what lets them in. */
export async function POST(request: Request) {
  // the apps call from inside the stack: through the tunnel this does not exist, whatever the token
  if (clientOf(request.headers).tunnel) return Response.json({ error: 'Not found' }, { status: 404 })
  const given = Buffer.from(new URL(request.url).searchParams.get('token') ?? '')
  const expected = Buffer.from(hookToken())
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return Response.json({ error: 'Wrong token' }, { status: 401 })
  const body = await smallBody(request, 1024 * 1024)
  if (!body) return Response.json({ error: 'Too large' }, { status: 413 })
  let payload
  try { payload = JSON.parse(body.toString('utf8')) } catch {} // answered below
  if (!payload || typeof payload !== 'object') return Response.json({ error: 'Not JSON' }, { status: 400 })
  appEvent(payload)
  return Response.json({ ok: true })
}
