import { clientOf } from '../../../../lib/auth/rules.ts'
import { linkDevice } from '../../../../lib/devices/index.ts'
import { smallBody } from '../../../../lib/smallBody.ts'

/** Trades a one-time code for the device's token. The code is all that lets it in. */
export async function POST(request: Request) {
  const body = await smallBody(request, 2_000)
  let given: { code?: unknown; name?: unknown } | null = null
  try { given = JSON.parse(body?.toString('utf8') ?? '') } catch {} // counts as a wrong code
  const result = linkDevice(given?.code, given?.name, clientOf(request.headers))
  if (typeof result === 'string') return Response.json({ error: result }, { status: result === 'tries' ? 429 : 401 })
  return Response.json(result, { headers: { 'Cache-Control': 'no-store' } })
}
