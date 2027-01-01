// Subtitles of a Movie or TV Request, which Bazarr looks after under the Radarr or Sonarr id.
import type { Account } from '../accounts.ts'
import { bazarr } from '../apps/bazarr.ts'
import { audit } from '../audit.ts'
import { db } from '../db.ts'
import { logMoment, requestRow } from './store.ts'
import { chooseProfile, haveWords, type Profile, type Subtitle } from './subtitlerules.ts'

const MAX_ASKS_A_DAY = 10
const MAX_SHOW_ASKS_A_DAY = 3 // an ask on a show searches for every episode of it
type Language ={ name: string; code2: string; enabled: boolean }
type Entry = { profileId: number | null; subtitles: Subtitle[] }

const movie = (type: string) => (type === 'movie' ? { path: '/movies', param: 'radarrid' } : { path: '/series', param: 'seriesid' })
const entryOf = async (type: string, appId: number, timeout?: number) => {
  const { path, param } = movie(type)
  return (await bazarr.get<{ data: Entry[] }>(`${path}?${param}%5B%5D=${appId}`, timeout)).data[0]
}
const nameIn = (languages: Language[]) => (code: string) => languages.find((l) => l.code2 === code)?.name ?? code

/** For the page, which does not wait long. `have` is null when Bazarr does not know the title yet. */
export async function subtitlesOf(type: 'movie' | 'tv', appId: number, timeout = 5000): Promise<{ languages: Language[]; have: string | null }> {
  const [languages, entry] = await Promise.all([bazarr.get<Language[]>('/system/languages', timeout), entryOf(type, appId, timeout)])
  if (!entry) return { languages, have: null }
  const files = type === 'movie' ? [entry.subtitles]
    : (await bazarr.get<{ data: Entry[] }>(`/episodes?seriesid%5B%5D=${appId}`, timeout)).data.map((e) => e.subtitles)
  return { languages, have: haveWords(files, nameIn(languages), type === 'tv') }
}

// one ask at a time: Bazarr takes the whole list of profiles, so two at once would drop one
let turn: Promise<unknown> = Promise.resolve()

/** What to tell who asked. Throws when Bazarr fails; its words are not for a Requester. */
export function askForSubtitles(account: Account, id: number, code: unknown): Promise<string> {
  const answer = turn.then(() => ask(account, id, code))
  turn = answer.catch(() => {})
  return answer
}

async function ask(account: Account, id: number, code: unknown): Promise<string> {
  const r = requestRow(id)
  if (!r || (r.media_type !== 'movie' && r.media_type !== 'tv')) return 'Subtitles can be asked for on a Movie or TV Request only.'
  const notYet = 'Subtitles can be asked for once this is Available.'
  if (r.app_id === null) return notYet
  // each ask can start a search, and the providers allow only so many a day. Counted before Bazarr is asked, so one that fails counts too
  const { asked, shows } = db().prepare("SELECT count(*) AS asked, count(json_extract(detail, '$.show')) AS shows FROM audit_log WHERE actor = ? AND action = 'Asked for subtitles' AND at > ?")
    .get(account.username, new Date(Date.now() - 86_400_000).toISOString()) as { asked: number; shows: number }
  if (asked >= MAX_ASKS_A_DAY) return `You asked for subtitles ${MAX_ASKS_A_DAY} times today, which is the limit. Try again tomorrow.`
  if (r.media_type === 'tv' && shows >= MAX_SHOW_ASKS_A_DAY) return `You asked for subtitles for a show ${MAX_SHOW_ASKS_A_DAY} times today, which is the limit. Try again tomorrow.`
  audit(account.username, 'Asked for subtitles', { request: id, title: r.title, ...(r.media_type === 'tv' && { show: true }), language: typeof code === 'string' ? code.slice(0, 8) : null })
  const languages = await bazarr.get<Language[]>('/system/languages')
  const language = languages.find((l) => l.code2 === code)
  if (!language) return 'Choose a language from the list.'
  const entry = await entryOf(r.media_type, r.app_id)
  if (!entry) return notYet
  const profiles = await bazarr.get<Profile[]>('/system/languages/profiles')
  const chosen = chooseProfile(profiles, entry.profileId, language.code2, nameIn(languages))
  if ('refusal' in chosen) return chosen.refusal
  // no search for a language the title has already: asking again and again would use up the providers' daily limit
  if (chosen.profileId === entry.profileId) return `Subtitles in ${language.name} were asked for before. Bazarr keeps looking for them by itself.`
  // Bazarr takes the whole list back, and a special profile does not survive that: the Admin's settings are worth more than an ask
  if (chosen.create && profiles.some((p) => p.profileType === 'enhanced')) return 'Bazarr has a special language profile, so only the Admin can add this language there.'

  // posting either list replaces it, so what is there goes back with it
  const settings = new URLSearchParams()
  const enabled = new Set(languages.filter((l) => l.enabled).map((l) => l.code2))
  const needed = (chosen.create?.items.map((i) => i.language) ?? [language.code2]).filter((c) => !enabled.has(c))
  if (needed.length) for (const c of new Set([...enabled, ...needed])) settings.append('languages-enabled', c)
  if (chosen.create) settings.set('languages-profiles', JSON.stringify([...profiles, chosen.create]))
  if ([...settings.keys()].length) await bazarr.post('/system/settings', settings)

  const { path, param } = movie(r.media_type), title = { [param]: String(r.app_id) }
  await bazarr.post(path, new URLSearchParams({ ...title, profileid: String(chosen.profileId) }))
  await bazarr.patch(path, new URLSearchParams({ ...title, action: 'search-missing' }))

  logMoment(id, 'subtitles', `Subtitles in ${language.name} were asked for`)
  return `Asked for subtitles in ${language.name}. Bazarr is searching for them now.`
}
