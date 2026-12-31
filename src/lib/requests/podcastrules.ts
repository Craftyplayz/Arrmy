// Decisions about podcast Requests, without I/O.
import { isIP } from 'node:net'

export const EPISODES_WAIT = 30 * 60_000
export const FIRST_EPISODES = 3
/** Every night at three. */
export const CHECK_SCHEDULE = '0 3 * * *'

const plain = (title: string) => title.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

type Wanted = { feedUrl: string; itunesId: number; title: string }
type Had = { feedUrl: string | null; itunesId: string | null; title: string }

/** The podcast Audiobookshelf already has: by feed, then iTunes id, then title. byName: only the title matched. */
export function sameAs<T extends Had>(wanted: Wanted, have: T[]): { podcast: T; byName: boolean } | undefined {
  const sure = have.find((h) => h.feedUrl === wanted.feedUrl) ?? have.find((h) => h.itunesId === String(wanted.itunesId))
  if (sure) return { podcast: sure, byName: false }
  const name = plain(wanted.title), named = name ? have.find((h) => plain(h.title) === name) : undefined
  return named && { podcast: named, byName: true }
}

/** The title as one folder name: no separators, no leading dot, 120 characters and 200 bytes at most. '' when nothing is left. */
export function folderName(title: string): string {
  // by code point, so no character is cut in half. Linux takes 255 bytes, which leaves room for " [iTunes id]"
  const chars = [...title.replace(/[/\\<>:"|?*\p{Cc}]/gu, ' ').replace(/\s+/g, ' ').replace(/^[. ]+/, '')].slice(0, 120)
  while (Buffer.byteLength(chars.join('')) > 200) chars.pop()
  return chars.join('').replace(/[. ]+$/, '')
}

// redirects and DNS rebinding are not covered here: Audiobookshelf's own request filter guards those
/** A feed on a public host name, over http or https. */
export function publicFeed(feedUrl: string): boolean {
  const url = URL.parse(feedUrl)
  if (!url || !['http:', 'https:'].includes(url.protocol)) return false
  const host = url.hostname.replace(/\.+$/, '')
  return !host.startsWith('[') && !isIP(host) && host.includes('.') && !/\.(local|internal|localhost|lan)$/.test(host)
}

export const sameFolder = (a: string, b: string) => a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase()
