'use server'

import { refresh } from 'next/cache'
import { requireAccount } from '../../lib/auth/session.ts'
import { newCode, setSends, unlinkDevice } from '../../lib/devices/index.ts'
import type { Source } from '../../lib/requests/watchlistrules.ts'
import { linkWatchlist, unlinkWatchlist } from '../../lib/requests/watchlists.ts'

export async function codeAction() {
  const { code, expiresAt } = newCode(await requireAccount())
  const until = new Date(expiresAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  return `Your code is ${code}. Type it on the device within 10 minutes, before ${until}. It works once. Then reload this page.`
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
