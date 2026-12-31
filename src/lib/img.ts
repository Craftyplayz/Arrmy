import { createHmac, timingSafeEqual } from 'node:crypto'
import { env } from './env.ts'
import { allowed, type Kind, sized } from './imgrules.ts'

/** As for sessions: a short secret could be guessed from one signature, so it counts as none. */
const secret = () => ((env.SESSION_SECRET?.length ?? 0) >= 32 ? env.SESSION_SECRET! : undefined)
const mac = (url: string, key: string) => createHmac('sha256', key).update(`img:${url}`).digest('base64url')

/** For the sign-in page only, whose visitors have no session: Arrmy vouches for this one address. */
export function vouchedFor(url: string, signature: string | null): boolean {
  const key = secret()
  if (!signature || !key) return false
  const given = Buffer.from(signature), expected = Buffer.from(mac(url, key))
  return given.length === expected.length && timingSafeEqual(given, expected)
}

/**
 * The address a page shows a picture by: through Arrmy when it comes from a known site.
 * A picture from any other site keeps its own address, so it still shows; add the site to imgrules to bring it in.
 * signedOut: for the sign-in page, where a picture Arrmy cannot fetch and vouch for is left out, so that page never sends a visitor elsewhere.
 */
export function shown(url: string | null | undefined, kind: Kind = 'poster', signedOut = false): string | null {
  if (!url) return null
  const from = sized(url, kind)
  const key = secret()
  if (signedOut) return allowed(from) && key ? `/api/img?${new URLSearchParams({ u: from, s: mac(from, key) })}` : null
  return allowed(from) ? `/api/img?${new URLSearchParams({ u: from })}` : url
}
