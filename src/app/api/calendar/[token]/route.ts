import { isCalendarToken } from '../../../../lib/calendar.ts'
import { upcoming } from '../../../../lib/requests/upcoming.ts'
import { toIcs } from '../../../../lib/requests/upcomingrules.ts'

export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const [, token] = /^([\w-]{43})\.ics$/.exec((await params).token) ?? []
  if (!token || !(await isCalendarToken(token))) return new Response(null, { status: 404 })
  return new Response(toIcs((await upcoming()).entries, Date.now()), {
    headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'private, max-age=600' },
  })
}
