import { env } from '../env.ts'
import { body, http } from './http.ts'

/** Needs no login and changes nothing. */
export async function plexVersion(timeout?: number): Promise<string | null> {
  const response = await http('plex', `${env.PLEX_URL}/identity`, { headers: { Accept: 'application/json' } }, timeout)
  return (await body<{ MediaContainer?: { version?: string } }>(response)).MediaContainer?.version ?? null
}

// Everything below needs PLEX_TOKEN.
const plex = async (path: string): Promise<any> =>
  (await body<any>(await http('plex', env.PLEX_URL + path, { headers: { Accept: 'application/json', 'X-Plex-Token': env.PLEX_TOKEN ?? '' } })))?.MediaContainer

type Kind = 'movie' | 'tv' | 'music'
const SECTION: Record<Kind, string> = { movie: 'movie', tv: 'show', music: 'artist' }
const sections = async (type: Kind): Promise<any[]> =>
  ((await plex('/library/sections'))?.Directory ?? []).filter((s: any) => s.type === SECTION[type])

const filesIn = (item: any): string[] => (item.Media ?? []).flatMap((m: any) => (m.Part ?? []).map((p: any) => p.file))

/** Whether Plex shows the movie, or every one of these episodes or tracks. Matched by TMDB or TVDB id, or by the file itself. */
export async function plexHas(type: Kind, id: number, wanted: { season: number | null; number: number | null; file: string | null }[]): Promise<boolean> {
  const guid = `${type === 'movie' ? 'tmdb' : 'tvdb'}://${id}`
  const files = new Set<string>(), episodes = new Set<string>()
  for (const section of await sections(type)) {
    // shortcut: every track of the library, matched by file alone (Plex shares no id with Lidarr); page it if a big library makes this slow
    if (type === 'music') {
      for (const file of ((await plex(`/library/sections/${section.key}/all?type=10`))?.Metadata ?? []).flatMap(filesIn)) files.add(file)
      continue
    }
    const items: any[] = (await plex(`/library/sections/${section.key}/all?type=${type === 'movie' ? 1 : 2}&includeGuids=1`))?.Metadata ?? []
    const matches = items.filter((i) => i.Guid?.some((g: any) => g.id === guid))
    if (type === 'movie') {
      if (matches.length) return true
      for (const file of items.flatMap(filesIn)) files.add(file)
    } else for (const show of matches) {
      for (const episode of (await plex(`/library/metadata/${show.ratingKey}/allLeaves`))?.Metadata ?? []) {
        episodes.add(`${episode.parentIndex}x${episode.index}`)
        for (const file of filesIn(episode)) files.add(file)
      }
    }
  }
  return wanted.length > 0 && wanted.every((w) => (w.file !== null && files.has(w.file)) || episodes.has(`${w.season}x${w.number}`))
}

/** Asks Plex to look for new files in its movie, show or music libraries. */
export async function plexScan(type: Kind): Promise<void> {
  for (const section of await sections(type)) await plex(`/library/sections/${section.key}/refresh`)
}

// plex.tv, as the server owner. Not documented: these are the calls python-plexapi's createExistingUser makes.
const plexTv = (path: string, init: RequestInit = {}) => http('plex.tv', env.PLEXTV_URL + path, {
  ...init,
  redirect: 'error', // these answer directly; a redirect would carry the owner's token to another site
  headers: { 'X-Plex-Token': env.PLEX_TOKEN ?? '', 'X-Plex-Client-Identifier': 'arrmy', 'X-Plex-Product': 'Arrmy', ...init.headers },
})

/** Invites this email into the owner's Plex Home, then shares every library of this server with it. */
export async function inviteToPlexHome(email: string): Promise<void> {
  if (!env.PLEX_TOKEN) throw new Error('PLEX_TOKEN is not set.')
  const identity = await body<any>(await http('plex', `${env.PLEX_URL}/identity`, { headers: { Accept: 'application/json' } }))
  const server = identity?.MediaContainer?.machineIdentifier
  if (!server) throw new Error('Plex did not say which server it is.')
  const message = (error: unknown) => error instanceof Error ? error.message : String(error)
  // a retry after a failed share meets an email already invited, which plex.tv may refuse: the share is still tried
  let homeFailed: string | undefined
  await plexTv(`/api/home/users?invitedEmail=${encodeURIComponent(email)}`, { method: 'POST' }).catch((error) => { homeFailed = message(error) })
  try {
    // plex.tv answers this one in XML only; its library ids are not the server's section keys
    const xml = await (await plexTv(`/api/servers/${encodeURIComponent(server)}`)).text()
    const libraries = [...xml.matchAll(/<Section\b[^>]*\sid="(\d+)"/g)].map((m) => Number(m[1]))
    if (!libraries.length) throw new Error('plex.tv lists no libraries on this server.')
    await plexTv(`/api/servers/${encodeURIComponent(server)}/shared_servers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        server_id: server,
        shared_server: { library_section_ids: libraries, invited_email: email },
        sharing_settings: { allowSync: '0', allowCameraUpload: '0', allowChannels: '0', filterMovies: '', filterTelevision: '', filterMusic: '' },
      }),
    })
  } catch (error) {
    throw new Error(homeFailed ? `the Plex Home invite failed: ${homeFailed}`
      : `the Plex Home invite went, but the libraries were not shared: ${message(error)}`)
  }
}
