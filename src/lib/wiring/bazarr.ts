import { bazarr } from '../apps/bazarr.ts'
import { env } from '../env.ts'
import { adminLogin, getSetting, mark, setSetting } from './settings.ts'

// none of these needs an account
const PROVIDERS = ['embeddedsubtitles', 'yifysubtitles', 'tvsubtitles', 'supersubtitles', 'subvault']
const PROFILE = 'English'

type Settings = Record<string, Record<string, unknown>>
type Profile = { profileId: number; name: string; [key: string]: unknown }

export async function bazarrWiring(): Promise<void> {
  const { username, password } = adminLogin()
  const current = await bazarr.get<Settings>('/system/settings')
  const form = new URLSearchParams()
  const set = (section: string, key: string, value: string | number | boolean) => {
    if (String(current[section]?.[key] ?? '') !== String(value)) form.set(`settings-${section}-${key}`, String(value))
  }

  if (current.auth?.type !== 'form' || current.auth?.username !== username || getSetting('login.bazarr') !== mark(password)) {
    form.set('settings-auth-type', 'form')
    form.set('settings-auth-username', username)
    form.set('settings-auth-password', password)
  }
  for (const [app, port, apiKey] of [['sonarr', 8989, env.SONARR_API_KEY], ['radarr', 7878, env.RADARR_API_KEY]] as const) {
    set(app, 'ip', app)
    set(app, 'port', port)
    set(app, 'apikey', apiKey ?? '')
    set('general', `use_${app}`, true)
  }

  const enabled = (current.general?.enabled_providers as string[] | undefined) ?? []
  const providers = [...PROVIDERS]
  const { OPENSUBTITLES_USERNAME: osUser, OPENSUBTITLES_PASSWORD: osPassword } = env
  if (osUser && osPassword) {
    providers.push('opensubtitlescom')
    set('opensubtitlescom', 'username', osUser)
    if (getSetting('login.opensubtitles') !== mark(osPassword)) form.set('settings-opensubtitlescom-password', osPassword)
  }
  if (providers.some((p) => !enabled.includes(p))) {
    for (const p of new Set([...enabled, ...providers])) form.append('settings-general-enabled_providers', p)
  }

  // posting either list replaces it, so what is there goes back with it
  // shortcut: an "enhanced" profile the Admin made is sent back flattened; only happens if ours is missing beside one
  const languages = await bazarr.get<{ code2: string; enabled: boolean }[]>('/system/languages')
  if (!languages.some((l) => l.code2 === 'en' && l.enabled)) {
    for (const code of new Set([...languages.filter((l) => l.enabled).map((l) => l.code2), 'en'])) form.append('languages-enabled', code)
  }
  const profiles = await bazarr.get<Profile[]>('/system/languages/profiles')
  let profile = profiles.find((p) => p.name === PROFILE)
  if (!profile) {
    profile = {
      profileId: Math.max(0, ...profiles.map((p) => p.profileId)) + 1,
      name: PROFILE,
      cutoff: null,
      items: [{ id: 1, language: 'en', hi: 'False', forced: 'False', audio_exclude: 'False', audio_only_include: 'False' }],
      mustContain: [],
      mustNotContain: [],
      originalFormat: 0,
      tag: null,
    }
    form.set('languages-profiles', JSON.stringify([...profiles, profile]))
  }
  for (const kind of ['serie', 'movie']) {
    set('general', `${kind}_default_enabled`, true)
    set('general', `${kind}_default_profile`, profile.profileId)
  }

  if ([...form.keys()].length) {
    await bazarr.post('/system/settings', form)
    setSetting('login.bazarr', mark(password))
    if (osPassword) setSetting('login.opensubtitles', mark(osPassword))
  }

  // the default profile only covers what Bazarr sees from now on
  for (const [path, idKey, param] of [['/movies', 'radarrId', 'radarrid'], ['/series', 'sonarrSeriesId', 'seriesid']] as const) {
    const { data } = await bazarr.get<{ data: Record<string, unknown>[] }>(path)
    const assign = new URLSearchParams()
    for (const item of data.filter((i) => i.profileId == null)) {
      assign.append(param, String(item[idKey]))
      assign.append('profileid', String(profile.profileId))
    }
    if ([...assign.keys()].length) await bazarr.post(path, assign)
  }
}
