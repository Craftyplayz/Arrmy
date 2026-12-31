import { arr, type ArrApp } from '../apps/arr.ts'
import { sab } from '../apps/sabnzbd.ts'
import { adminLogin, getSetting, mark, setSetting } from './settings.ts'

/** Forms login as the Admin, required from every address. */
export async function arrLogin(app: ArrApp): Promise<void> {
  const { username, password } = adminLogin()
  const host = await arr(app).get<Record<string, unknown>>('/config/host')
  if (
    host.username === username &&
    host.authenticationMethod === 'forms' &&
    host.authenticationRequired === 'enabled' &&
    getSetting(`login.${app}`) === mark(password)
  ) return
  // GET gives the password hashed, so both fields must be sent in plain text or the hash becomes the password
  await arr(app).put(`/config/host/${host.id}`, {
    ...host,
    authenticationMethod: 'forms',
    authenticationRequired: 'enabled',
    username,
    password,
    passwordConfirmation: password,
  })
  setSetting(`login.${app}`, mark(password))
}

/** SABnzbd's login and the categories Radarr, Sonarr and Lidarr file into. */
export async function sabnzbd(): Promise<void> {
  const { username, password } = adminLogin()
  const { config } = await sab<{ config: { misc: { username: string } } }>('get_config', { section: 'misc' })
  if (config.misc.username !== username || getSetting('login.sabnzbd') !== mark(password)) {
    await sab('set_config', { section: 'misc', keyword: 'username', value: username })
    await sab('set_config', { section: 'misc', keyword: 'password', value: password })
    setSetting('login.sabnzbd', mark(password))
  }
  const current = (await sab<{ config: { categories?: { name: string; dir: string }[] } }>('get_config', { section: 'categories' })).config.categories ?? [] // a fresh SABnzbd has none
  for (const name of ['movies', 'tv', 'music']) {
    if (!current.some((c) => c.name === name && c.dir === name)) await sab('set_config', { section: 'categories', name, dir: name })
  }
}
