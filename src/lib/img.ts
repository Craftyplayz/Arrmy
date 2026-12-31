import { createHmac, timingSafeEqual } from 'node:crypto'
import { env } from './env.ts'
import { allowed, type Kind, sized } from './imgrules.ts'

const mac = (url: string) => createHmac('sha256', env.SESSION_SECRET ?? '').update(`img:${url}`).digest('base64url')

/** For the sign-in page only, whose visitors have no session: Arrmy vouches for this one address. */
export function vouchedFor(url: string, signature: string | null): boolean {
  if (!signature || !env.SESSION_SECRET) return false
  const given = Buffer.from(signature), expected = Buffer.from(mac(url))
  return given.length === expected.length && timingSafeEqual(given, expected)
}

/**
 * The address a page shows a picture by: through Arrmy when it comes from a known site.
 * A picture from any other site keeps its own address, so it still shows; add the site to imgrules to bring it in.
 */
export function shown(url: string | null | undefined, kind: Kind = 'poster', signedOut = false): string | null {
  if (!url) return null
  const from = sized(url, kind)
  if (!allowed(from)) return url
  return `/api/img?${new URLSearchParams({ u: from, ...(signedOut && env.SESSION_SECRET && { s: mac(from) }) })}`
}
