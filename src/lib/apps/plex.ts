import { env } from '../env.ts'
import { body, http } from './http.ts'

/** Needs no login and changes nothing. */
export async function plexVersion(timeout?: number): Promise<string | null> {
  const response = await http('plex', `${env.PLEX_URL}/identity`, { headers: { Accept: 'application/json' } }, timeout)
  return (await body<{ MediaContainer?: { version?: string } }>(response)).MediaContainer?.version ?? null
}

let machine: string | undefined
/** The id app.plex.tv knows this server by. Needs no login; kept in memory. */
export async function plexMachineId(timeout?: number): Promise<string | null> {
  if (!machine) {
    const response = await http('plex', `${env.PLEX_URL}/identity`, { headers: { Accept: 'application/json' } }, timeout)
    machine = (await body<{ MediaContainer?: { machineIdentifier?: string } }>(response)).MediaContainer?.machineIdentifier
  }
  return machine ?? null
}

// Everything below needs PLEX_TOKEN.
const plex = async (path: string): Promise<any> =>
  (await body<any>(await http('plex', env.PLEX_URL + path, { headers: { Accept: 'application/json', 'X-Plex-Token': env.PLEX_TOKEN ?? '' } })))?.MediaContainer

const kept = new Map<string, { at: number; got: Promise<any> }>()
/** A listing of the library, kept for 20 seconds: a round that checks several Requests reads each section once, not once for each. */
function listed(path: string): Promise<any> {
  const hit = kept.get(path)
  if (hit && Date.now() - hit.at < 20_000) return hit.got
  const got = plex(path)
  got.catch(() => kept.delete(path))
  kept.set(path, { at: Date.now(), got })
  // every track of a music library is tens of megabytes: not held until the next Request that asks
  setTimeout(() => { if (kept.get(path)?.got === got) kept.delete(path) }, 20_000).unref()
  return got
}

type Kind = 'movie' | 'tv' | 'music'
const SECTION: Record<Kind, string> = { movie: 'movie', tv: 'show', music: 'artist' }
const sections = async (type: Kind): Promise<any[]> =>
  ((await listed('/library/sections'))?.Directory ?? []).filter((s: any) => s.type === SECTION[type])

const filesIn = (item: any): string[] => (item.Media ?? []).flatMap((m: any) => (m.Part ?? []).map((p: any) => p.file))

/**
 * Null unless Plex shows the movie, or every one of these episodes or tracks: then the ratingKey of the movie, show or artist.
 * Matched by TMDB or TVDB id, or by the file itself.
 */
export async function plexHas(type: Kind, id: number, wanted: { season: number | null; number: number | null; file: string | null }[]): Promise<string | null> {
  const guid = `${type === 'movie' ? 'tmdb' : 'tvdb'}://${id}`
  const files = new Map<string, string>(), episodes = new Map<string, string>() // to the ratingKey
  for (const section of await sections(type)) {
    // shortcut: every track of the library, matched by file alone (Plex shares no id with Lidarr); page it if a big library makes this slow
    if (type === 'music') {
      for (const track of (await listed(`/library/sections/${section.key}/all?type=10`))?.Metadata ?? []) for (const file of filesIn(track)) files.set(file, String(track.grandparentRatingKey ?? ''))
      continue
    }
    const items: any[] = (await listed(`/library/sections/${section.key}/all?type=${type === 'movie' ? 1 : 2}&includeGuids=1`))?.Metadata ?? []
    const matches = items.filter((i) => i.Guid?.some((g: any) => g.id === guid))
    if (type === 'movie') {
      if (matches.length) return String(matches[0].ratingKey ?? '')
      for (const item of items) for (const file of filesIn(item)) files.set(file, String(item.ratingKey ?? ''))
    } else for (const show of matches) {
      for (const episode of (await plex(`/library/metadata/${show.ratingKey}/allLeaves`))?.Metadata ?? []) {
        episodes.set(`${episode.parentIndex}x${episode.index}`, String(show.ratingKey ?? ''))
        for (const file of filesIn(episode)) files.set(file, String(show.ratingKey ?? ''))
      }
    }
  }
  const keys = wanted.map((w) => (w.file === null ? undefined : files.get(w.file)) ?? episodes.get(`${w.season}x${w.number}`))
  return keys.length && keys.every((k) => k !== undefined) ? keys[0]! : null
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
