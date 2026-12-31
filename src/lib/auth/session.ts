import { randomBytes } from 'node:crypto'
import { cookies, headers } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { type Account, adminReady, deleteSession, devicePurpose, sessionAccount, signIn } from '../accounts.ts'
import { audit } from '../audit.ts'
import { env } from '../env.ts'
import { clientOf, isSameOrigin, isSecure, sign, unsign } from './rules.ts'

export type { Account }

const SESSION = 'arrmy_session'
const DEVICE = 'arrmy_device'

/** A short secret could be guessed from one cookie, so it counts as none. */
const usableSecret = () => ((env.SESSION_SECRET?.length ?? 0) >= 32 ? env.SESSION_SECRET : undefined)

async function sessionId(): Promise<string | undefined> {
  const cookie = (await cookies()).get(SESSION)?.value
  const secret = usableSecret()
  return secret && unsign('session', cookie, secret)
}

export async function currentAccount(): Promise<Account | null> {
  const id = await sessionId()
  if (!id) return null
  await adminReady() // a changed ADMIN_PASSWORD ends the Admin's old sessions first
  return sessionAccount(id)
}

/** For pages and server actions. */
export async function requireAccount(): Promise<Account> {
  return (await currentAccount()) ?? redirect('/sign-in')
}

/** For pages and server actions: not found for a Requester. */
export async function requireAdmin(): Promise<Account> {
  const account = await requireAccount()
  return account.role === 'admin' ? account : notFound()
}

/**
 * For route handlers: the account, or the refusal to return.
 * Next checks Origin for server actions only, so this does it for route handlers.
 */
export async function accountOrRefusal(request: Request, role?: 'admin'): Promise<Account | Response> {
  if (!isSameOrigin(request.method, request.headers)) return Response.json({ error: 'Wrong origin' }, { status: 403 })
  const account = await currentAccount()
  if (!account) return Response.json({ error: 'Not signed in' }, { status: 401 })
  if (role === 'admin' && account.role !== 'admin') return Response.json({ error: 'Admin only' }, { status: 403 })
  return account
}

/** Signs this browser in. Returns what went wrong, or undefined. */
export async function startSession(username: string, password: string): Promise<string | undefined> {
  const secret = usableSecret()
  if (!secret) {
    console.error('[auth] Nobody can sign in: SESSION_SECRET is not set or is shorter than 32 characters.')
    return 'Sign-in is switched off: SESSION_SECRET is not set or is shorter than 32 characters.'
  }
  const jar = await cookies(), requestHeaders = await headers()
  const purpose = await devicePurpose(username)
  const device = unsign(purpose, jar.get(DEVICE)?.value, secret)
  const result = await signIn(username, password, clientOf(requestHeaders), device)
  if ('problem' in result) return result.problem
  const old = await sessionId()
  if (old) deleteSession(old)

  const options = {
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecure(requestHeaders),
    // the longest browsers allow: the server's own expiry decides, and pages cannot renew a cookie
    maxAge: 400 * 24 * 60 * 60,
  } as const
  jar.set(SESSION, sign('session', result.session, secret), options)
  jar.set(DEVICE, sign(purpose, device ?? randomBytes(16).toString('base64url'), secret), options)
}

export async function endSession(): Promise<void> {
  const id = await sessionId()
  const account = await currentAccount()
  if (id) deleteSession(id)
  if (account) audit(account.username, 'Signed out')
  ;(await cookies()).delete(SESSION)
}
