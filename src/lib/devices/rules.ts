// Decisions about linked devices, without I/O.
import { createHash } from 'node:crypto'

export const CODE_LIFETIME = 10 * 60_000
export const CODE_LENGTH = 8
/** How much of a code only says which code it is. The rest leaves 31^5 possibilities for MAX_WRONG_TRIES guesses. */
export const CODE_PREFIX = 3
export const MAX_WRONG_TRIES = 5
/** Wrong codes from everywhere together in ATTEMPT_WINDOW, the tunnel and the LAN apart. High, so a few addresses cannot stop everyone from linking. */
export const MAX_WRONG_CODES = 10_000
/** Without 0, O, 1, I and L. */
export const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
export const FILES_PER_ANSWER = 200

/** A code as typed by hand. */
export const plainCode = (typed: unknown) => (typeof typed === 'string' ? typed.slice(0, 50).toUpperCase().replace(/[\s-]/g, '') : '')

export const deviceName = (given: unknown) =>
  (typeof given === 'string' ? [...given.replace(/\p{C}+/gu, ' ').trim()].slice(0, 60).join('') : '') || 'Device'

const MAX_BYTES = 120

/** One segment of a path on the device, whose file system may be FAT. A name that is too long loses its middle, so chapters keep their numbers. */
export function safeSegment(name: string, extension = ''): string {
  const clean = name.normalize('NFC').replace(/[\p{C}\p{Zl}\p{Zp}/\\:*?"<>|]+/gu, '_').replace(/\.{2,}/g, '.').replace(/^[\s.]+|[\s.]+$/g, '') || 'Unknown'
  const fits = (text: string) => Buffer.byteLength(text + extension) <= MAX_BYTES
  if (fits(clean)) return clean + extension
  // the hash keeps two names apart that differ only in what is cut
  const start = [...clean], end = start.splice(start.length >> 1), hash = createHash('sha256').update(clean).digest('hex').slice(0, 6)
  const cut = () => `${start.join('')}~${end.join('')}~${hash}`
  while (!fits(cut())) start.length > end.length ? start.pop() : end.shift()
  return cut() + extension
}

/** Where a "Range: bytes=N-" starts; undefined for no range, or a kind that is not supported and so ignored. */
export function rangeStart(header: string | null | undefined): number | undefined {
  const start = /^bytes=(\d{1,15})-$/.exec(header?.trim() ?? '')?.[1]
  return start === undefined ? undefined : Number(start)
}
