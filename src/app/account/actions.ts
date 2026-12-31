'use server'

import { refresh } from 'next/cache'
import { requireAccount } from '../../lib/auth/session.ts'
import { newCode, setSends, unlinkDevice } from '../../lib/devices/index.ts'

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
