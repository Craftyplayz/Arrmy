import { db } from '../../../lib/db.ts'
import { env } from '../../../lib/env.ts'

export const dynamic = 'force-dynamic'

export function GET() {
  db().prepare('SELECT 1').get()
  return Response.json({ ok: true, version: env.ARRMY_VERSION })
}
