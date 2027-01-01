'use server'

import { refresh } from 'next/cache'
import { headers } from 'next/headers'
import { isSecure } from '../../lib/auth/rules.ts'
import { requireAccount } from '../../lib/auth/session.ts'
import { newCalendarToken, removeCalendar } from '../../lib/calendar.ts'
import { newCode, setSends, unlinkDevice } from '../../lib/devices/index.ts'
import { publicUrl } from '../../lib/publicUrl.ts'
import type { Source } from '../../lib/requests/watchlistrules.ts'
import { linkWatchlist, unlinkWatchlist } from '../../lib/requests/watchlists.ts'

export async function codeAction() {
  const { code, expiresAt } = newCode(await requireAccount())
  const until = new Date(expiresAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  return `Your code is ${code}. Type it on the device within 10 minutes, before ${until}. It works once. Then reload this page.`
}

export async function calendarAction() {
  const path = `/api/calendar/${newCalendarToken(await requireAccount())}.ics`, asked = await headers()
  // the public address, so that the calendar also updates away from home
  const address = publicUrl('arrmy', path) ?? `${isSecure(asked) ? 'https' : 'http'}://${asked.get('host')}${path}`
  refresh()
  return `Copy this address now, it is not shown again. In your calendar app, add a calendar by its address: ${address}`
}

export async function removeCalendarAction() {
  removeCalendar(await requireAccount())
  refresh()
  return 'The link is deleted.'
}

export async function unlinkAction() {
  unlinkDevice(await requireAccount())
  refresh()
  return 'Unlinked.'
}

export async function sendAction(_previous: string | undefined, form: FormData) {
  setSends((await requireAccount()).id, form.get('on') === 'yes')
  refresh()
  return undefined
}

const sourceOf = (form: FormData): Source | undefined => (['trakt', 'plex', 'plex-own'] as const).find((s) => s === form.get('source'))

export async function linkWatchlistAction(_previous: string | undefined, form: FormData) {
  const account = await requireAccount(), source = sourceOf(form)
  if (!source) return 'That watchlist cannot be linked.'
  // the Admin's box, saved unticked
  if (source === 'plex-own' && form.get('own') !== 'yes') unlinkWatchlist(account, source)
  else {
    const problem = linkWatchlist(account, source, form.get('list'))
    if (problem) return problem
  }
  refresh()
  return 'Saved.'
}

export async function unlinkWatchlistAction(_previous: string | undefined, form: FormData) {
  const account = await requireAccount(), source = sourceOf(form)
  if (!source) return 'That watchlist is not known.'
  unlinkWatchlist(account, source)
  refresh()
  return 'Unlinked.'
}
