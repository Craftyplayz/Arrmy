import { timingSafeEqual } from 'node:crypto'
import { hookToken } from '../../../../lib/apps/hookToken.ts'
import { appEvent } from '../../../../lib/requests/loop.ts'

/** Radarr's and Sonarr's webhook. No session: the token in the URL, made from SESSION_SECRET, is what lets them in. */
export async function POST(request: Request) {
  const given = Buffer.from(new URL(request.url).searchParams.get('token') ?? '')
  const expected = Buffer.from(hookToken())
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return Response.json({ error: 'Wrong token' }, { status: 401 })
  const payload = await request.json().catch(() => null)
  if (!payload || typeof payload !== 'object') return Response.json({ error: 'Not JSON' }, { status: 400 })
  appEvent(payload)
  return Response.json({ ok: true })
}
