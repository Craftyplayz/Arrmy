// Signs in as the Admin (the account the Wiring registers) and uses that account's key, kept in memory only.
import { env } from '../env.ts'
import { adminLogin } from '../wiring/settings.ts'
import { body, HttpError } from './http.ts'

type User = { apiKey?: string | null; authKeys?: { name: string | null; key: string | null }[] }
export type Library = { id: number; name: string; type: number; folders: string[] }

let key: string | undefined

// not the shared wrapper: Kavita lists what is wrong with a new password as descriptions, which it would drop
async function send<T>(method: string, path: string, json?: unknown, headers: Record<string, string> = {}, timeout = 30_000): Promise<T> {
  const what = `kavita ${method} ${path.split('?')[0]}`
  let response: Response
  try {
    response = await fetch(`${env.KAVITA_URL}${path}`, {
      method,
      headers: { ...headers, ...(json === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: json === undefined ? undefined : JSON.stringify(json),
      signal: AbortSignal.timeout(timeout),
    })
  } catch (error) {
    throw new Error(`${what}: ${(error as { cause?: { code?: string } }).cause?.code ?? (error as Error).message}`)
  }
  if (response.ok) return body<T>(response)
  let said = await response.text().catch(() => '')
  try {
    const parsed = JSON.parse(said)
    if (Array.isArray(parsed)) said = parsed.map((f) => f.description ?? f).join('; ')
  } catch {}
  throw new HttpError(`${what}: ${response.status} ${said}`.slice(0, 500), response.status)
}

/** 'register' makes the first account, which Kavita gives the admin role. */
async function signIn(how: 'login' | 'register', timeout?: number): Promise<void> {
  const user = await send<User>('POST', `/api/Account/${how}`, adminLogin(), {}, timeout)
  key = user.apiKey || user.authKeys?.find((k) => k.name === 'opds')?.key || undefined
  if (!key) throw new Error(`kavita ${how}: the answer holds no key`)
}

async function call<T>(method: string, path: string, json?: unknown, timeout?: number): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    if (!key) await signIn('login', timeout)
    try {
      return await send<T>(method, path, json, { 'x-api-key': key! }, timeout)
    } catch (error) {
      if (attempt || !(error instanceof HttpError) || error.status !== 401) throw error
      key = undefined // the key was rotated, or Kavita was set up again
    }
  }
}

export const kavita = {
  /** Registers the Admin if Kavita has no account yet. */
  setUp: async () => {
    if (!(await send<boolean>('GET', '/api/Admin/exists'))) await signIn('register')
  },
  version: async (timeout?: number) => (await call<{ kavitaVersion: string }>('GET', '/api/Server/server-info-slim', undefined, timeout)).kavitaVersion,
  libraries: () => call<Library[]>('GET', '/api/Library/libraries'),
  createLibrary: (library: Record<string, unknown>) => call('POST', '/api/Library/create', library),
  scan: (libraryId: number, force = false) => call('POST', `/api/Library/scan?libraryId=${libraryId}&force=${force}`),
}
