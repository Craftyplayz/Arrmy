// Pure: what a person may type to link a watchlist, and the ids a list's entries carry.

export type Source = 'trakt' | 'plex' | 'plex-own'
export type Ids = { tmdb?: number; tvdb?: number; imdb?: string }

const SLUG = '[A-Za-z0-9][A-Za-z0-9_-]{0,63}'
const TRAKT = new RegExp(`^(?:https://(?:app\\.)?trakt\\.tv/users/(${SLUG})(?:/[A-Za-z0-9_/-]*)?|(${SLUG}))$`)

/** The slug of a Trakt username or profile address, or null. */
export function traktSlug(input: unknown): string | null {
  const found = typeof input === 'string' ? TRAKT.exec(input.trim()) : null
  return found ? (found[1] ?? found[2]!).toLowerCase() : null
}

/** The id of a Plex watchlist RSS link, or null. */
export const plexFeedId = (input: unknown): string | null =>
  (typeof input === 'string' ? /^https:\/\/rss\.plex\.tv\/([0-9a-fA-F-]{20,64})\/?$/.exec(input.trim())?.[1] : undefined) ?? null

export const whole = (n: unknown): number | undefined => (Number.isSafeInteger(n) && (n as number) > 0 ? n as number : undefined)

/** Plex's guids, as "tmdb://603". */
export function guidIds(guids: unknown): Ids {
  const ids: Ids = {}
  for (const guid of Array.isArray(guids) ? guids : []) {
    const [, source, id] = /^(tmdb|tvdb|imdb):\/\/(tt\d{1,12}|\d{1,12})$/.exec(String(guid)) ?? []
    if (source === 'imdb') { if (id!.startsWith('tt')) ids.imdb = id }
    else if (source === 'tmdb' || source === 'tvdb') ids[source] = whole(Number(id))
  }
  return ids
}
