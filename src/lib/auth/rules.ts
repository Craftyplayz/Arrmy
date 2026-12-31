import { createHmac, timingSafeEqual } from 'node:crypto'
import { isIP } from 'node:net'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

// --- Accounts

/** What is wrong with a new username, or undefined. */
export function usernameProblem(username: string): string | undefined {
  if (!/^[a-z0-9._-]{2,32}$/i.test(username)) return 'A username is 2 to 32 letters, digits, dots, dashes or underscores.'
  if (/^(arrmy|doctarr)$/i.test(username)) return 'That username is reserved.' // the audit log's own actors
}

export function passwordProblem(password: string): string | undefined {
  if (password.length < 10) return 'A password needs at least 10 characters.'
  if (password.length > 200) return 'A password can have at most 200 characters.'
}

// --- Sessions

export const SESSION_LIFETIME = 30 * DAY

/** The new expiry when a session in use is due for renewal (once a day, not a write per page), or undefined. */
export function renewedExpiry(expiresAt: number, now: number): number | undefined {
  if (now + SESSION_LIFETIME - expiresAt >= DAY) return now + SESSION_LIFETIME
}

const mac = (purpose: string, value: string, secret: string) =>
  createHmac('sha256', secret).update(`${purpose}:${value}`).digest('base64url')

/** purpose keeps a cookie signed for one use from being accepted for another. */
export const sign = (purpose: string, value: string, secret: string) => `${value}.${mac(purpose, value, secret)}`

/** The signed value, or undefined when the cookie was not signed by us for this purpose. */
export function unsign(purpose: string, cookie: string | undefined, secret: string): string | undefined {
  const [value, signature, ...rest] = cookie?.split('.') ?? []
  if (!value || !signature || rest.length) return
  const given = Buffer.from(signature), expected = Buffer.from(mac(purpose, value, secret))
  if (given.length === expected.length && timingSafeEqual(given, expected)) return value
}

// --- Rate limit

export const ATTEMPT_WINDOW = 15 * MINUTE
export const MAX_ATTEMPTS = 10
/** Password checks at once for unknown browsers on the internet, so a flood from many addresses cannot stall the LAN. */
export const MAX_TUNNEL_CHECKS = 8

export type Client = { ip: string; tunnel: boolean }

/**
 * Cloudflare always sets CF-Connecting-IP itself, so a visitor from the internet can neither forge nor omit it.
 * Without it the request came straight to the LAN port, and X-Forwarded-For is what Next filled in from the socket.
 * Someone already on the LAN can forge both; what still bounds them is the limit per username.
 */
export function clientOf(headers: Pick<Headers, 'get'>): Client {
  const cloudflare = headers.get('cf-connecting-ip')
  const ip = (cloudflare ?? headers.get('x-forwarded-for')?.split(',')[0] ?? '').trim().replace(/^::ffff:(?=\d+\.)/i, '')
  return { ip: isIP(ip) ? ip : 'unknown', tunnel: cloudflare !== null }
}

/** An IPv6 visitor owns a whole /64, so that is what counts as one address. */
export function network(ip: string): string {
  if (isIP(ip) !== 6) return ip
  const [head, tail] = new URL(`http://[${ip.split('%')[0]}]`).hostname.slice(1, -1).split('::')
  const start = head.split(':').filter(Boolean), end = tail?.split(':').filter(Boolean) ?? []
  return [...start, ...Array(8 - start.length - end.length).fill('0'), ...end].slice(0, 4).join(':') + '::/64'
}

/**
 * The lockout rule: 10 failed tries in 15 minutes lock a bucket until the oldest is 15 minutes old. Tries made while
 * locked are not counted, so they never prolong it. The buckets are the address and the username, and an attacker
 * cannot use them to keep the Admin out: a browser that signed in to this account before (signed device cookie) has
 * only its own bucket, and a username's tries through the tunnel and on the LAN port are counted apart, so nobody on
 * the internet can lock the LAN.
 */
export function bucketsFor(username: string, client: Client, device: string | undefined): string[] {
  if (device) return [`device:${device}`]
  return [`ip:${network(client.ip)}`, `username:${client.tunnel ? 'tunnel' : 'lan'}:${username}`]
}

export const isLocked = (failedAt: number[], now: number) =>
  failedAt.filter((at) => at > now - ATTEMPT_WINDOW).length >= MAX_ATTEMPTS

// --- Requests

const isHttps = (headers: Pick<Headers, 'get'>) => headers.get('x-forwarded-proto')?.split(',')[0].trim() === 'https'

/** Whether cookies get Secure: always through the tunnel. Plain http on the LAN port must still work. */
export const isSecure = (headers: Pick<Headers, 'get'>) => clientOf(headers).tunnel || isHttps(headers)

/** Where to send a visitor who came through the tunnel over plain http, or undefined. */
export function httpsUrl(headers: Pick<Headers, 'get'>, pathAndQuery: string): string | undefined {
  if (clientOf(headers).tunnel && !isHttps(headers)) return `https://${headers.get('host')}${pathAndQuery}`
}

/** Paths open without signing in. The /api ones check a token or signature themselves. */
export const isPublicPath = (path: string) =>
  /^\/(sign-in|api\/health|api\/discord|api\/hooks|api\/device|api\/doctarr|api\/img|api\/metrics|_next)(\/|$)/.test(path) || /^\/[^/]+\.[a-z0-9]+$/i.test(path)

/**
 * Whether a state-changing request came from our own pages. SameSite=Lax is not enough: the other apps on the same
 * domain are "same site". Browsers send Origin with every such request, so a missing one is refused.
 */
export function isSameOrigin(method: string, headers: Pick<Headers, 'get'>): boolean {
  if (method === 'GET' || method === 'HEAD') return true
  const origin = headers.get('origin')
  return !!origin && URL.canParse(origin) && new URL(origin).host === headers.get('host')
}
