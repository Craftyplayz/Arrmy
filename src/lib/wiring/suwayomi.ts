// Suwayomi: more manga sites for Mangarr, which manages it: it adds the store, installs a site's extension, reads one page as
// a test, and only then uses the site. Extensions are other people's code: how it is locked in is in docker-compose.yml.
// Nothing updates an installed extension by itself; the Admin does that in Mangarr (Settings, Suwayomi sites).
import { mangarr } from '../apps/mangarr.ts'
import { env } from '../env.ts'
import { dayPassed, getSetting, mark, setSetting, stamp } from './settings.ts'

type Site = { id: string; pkg: string; missing: boolean; checking: boolean; check: { result: string } | null }
type Overview = { state: string; message: string; saved_address: boolean; stores: { url: string }[]; sites: Site[] }

/** The only store. docker-compose.yml puts Suwayomi back to it on every start; here it is added when that failed. */
export const STORE = 'https://github.com/keiyoushi/extensions/raw/repo/index.pb'
// Large English libraries on separate sites that Mangarr does not read itself. None needs a browser or an account.
export const SITES = ['mangapill', 'mangakatana', 'mangatown', 'mangafreak', 'mangahubio', 'mangarawclub'].map((name) => `eu.kanade.tachiyomi.extension.en.${name}`)

const SLOW = 120_000 // it downloads an extension, or waits for a site

export async function suwayomi(): Promise<void> {
  const password = env.SUWAYOMI_PASSWORD
  if (!password) throw new Error('SUWAYOMI_PASSWORD is not set')
  const api = mangarr(SLOW)
  let now = await api.get<Overview>('/suwayomi')

  // the password is never shown, so what was given is remembered
  if (!now.saved_address || now.state === 'login' || getSetting('login.mangarr.suwayomi') !== mark(password)) {
    now = await api.put<Overview>('/suwayomi/connection', { url: 'http://127.0.0.1:4567', auth: 'basic', username: 'admin', password })
    setSetting('login.mangarr.suwayomi', mark(password))
  }
  if (now.state !== 'ready') throw new Error(now.message || `Mangarr says Suwayomi is ${now.state}`)
  if (!now.stores.some((s) => s.url === STORE)) now = await api.post<Overview>('/suwayomi/stores', { url: STORE })

  // a site the Admin switched off stays off, and one the Admin added is left alone
  const failed: string[] = []
  for (const pkg of SITES) {
    if (now.sites.some((s) => s.pkg === pkg && !s.missing)) continue
    await api.post('/suwayomi/sites', { pkg, language: 'en' }).catch((error: Error) => failed.push(`${pkg.split('.').pop()}: ${error.message}`))
  }
  // a site that fails its test stays off until a later test passes, and Mangarr does not test again by itself
  const broken = now.sites.filter((s) => SITES.includes(s.pkg) && !s.missing && !s.checking && s.check?.result !== 'works')
  if (broken.length && dayPassed('suwayomi.checked')) {
    stamp('suwayomi.checked')
    for (const { id } of broken) await api.post(`/suwayomi/sites/${id}/check`)
  }
  if (failed.length) throw new Error(failed.join('; '))
}
