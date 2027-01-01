// Signs in as the Admin (the account the Wiring registers) and uses that account's key, kept in memory only.
import { env } from '../env.ts'
import { adminLogin } from '../wiring/settings.ts'
import { body, HttpError } from './http.ts'

type User = { apiKey?: string | null; authKeys?: { name: string | null; key: string | null }[] }
export type Library = { id: number; name: string; type: number; folders: string[] }

let key: string | undefined
let signing: Promise<void> | undefined // one sign-in for calls made together: Kavita answers 500 to several at once
const signedIn = (timeout?: number) => (signing ??= signIn('login', timeout).finally(() => { signing = undefined }))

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
  const text = await response.text().catch(() => '')
  // an answer could repeat the password or an invite's token: only the descriptions of what is wrong go on
  const secret = typeof json === 'object' && json !== null && 'password' in json
  let said = secret ? '' : text
  try {
    const parsed = JSON.parse(text)
    if (Array.isArray(parsed)) said = parsed.map((f) => f?.description ?? (secret ? '' : f)).filter(Boolean).join('; ')
  } catch {}
  throw new HttpError(`${what}: ${response.status} ${said}`.trim().slice(0, 500), response.status)
}

/** 'register' makes the first account, which Kavita gives the admin role. */
async function signIn(how: 'login' | 'register', timeout?: number): Promise<void> {
  const user = await send<User>('POST', `/api/Account/${how}`, adminLogin(), {}, timeout)
  key = user.apiKey || user.authKeys?.find((k) => k.name === 'opds')?.key || undefined
  if (!key) throw new Error(`kavita ${how}: the answer holds no key`)
}

async function call<T>(method: string, path: string, json?: unknown, timeout?: number): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    if (!key) await signedIn(timeout)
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

/** Someone reading now. clientInfo also holds an IP address, which is never read. */
export type Reading = {
  username: string; startTimeUtc: string
  activityData: { startTimeUtc?: string; endTimeUtc?: string | null; seriesId: number; seriesName: string; chapterTitle?: string; libraryName?: string; startPage?: number; endPage?: number; totalPages?: number; clientInfo?: { browser?: string; deviceType?: string } }[]
}

/** What the Dashboard reads. Kavita 0.9's routes. */
export const kavitaStats = {
  reading: (timeout = 5000) => call<Reading[]>('GET', '/api/Activity/current', undefined, timeout),
  totals: (timeout = 5000) => call<{ seriesCount: number; totalFiles: number; totalSize: number }>('GET', '/api/Stats/server/stats', undefined, timeout),
  files: (timeout = 5000) => call<{ fileBreakdown?: { extension: string; totalFiles: number }[] }>('GET', '/api/Stats/server/file-breakdown', undefined, timeout),
  /** A series' cover. The key goes in the address because Kavita reads it nowhere else for pictures; the address is never shown or logged. */
  cover: async (seriesId: number) => {
    if (!key) await signedIn(10_000)
    const response = await fetch(`${env.KAVITA_URL}/api/image/series-cover?seriesId=${seriesId}&apiKey=${encodeURIComponent(key!)}`, { signal: AbortSignal.timeout(10_000) })
    if (!response.ok) throw new HttpError(`kavita GET /api/image/series-cover: ${response.status}`, response.status)
    return response
  },
}

type Member = { id: number; username: string; email: string | null; isPending: boolean }

/** Sets the password that finishes an invite. The token is the one in the invite's link. */
const confirm = (link: string, { username, email }: Pick<Member, 'username' | 'email'>, password: string) =>
  call('POST', '/api/Account/confirm-email', {
    email, username, password, token: new URLSearchParams(link.slice(link.indexOf('?') + 1)).get('token'),
  })

export const kavitaUsers = {
  /** Invites that were never finished count too, and so does an email: it must be unique, and an invite's email is its username. */
  named: async (username: string) =>
    (await call<Member[]>('GET', '/api/Users?includePending=true'))
      .filter((m) => [m.username, m.email].some((name) => name?.toLowerCase() === username.toLowerCase())),
  /** Kavita has no other way to add a user than an invite. The username is no email address, so Kavita sends no mail and answers with the link. */
  create: async (username: string, password: string, created: (id: number) => void) => {
    const libraries = (await kavita.libraries()).map((l) => l.id)
    if (!libraries.length) throw new Error('Kavita has no library yet')
    const { emailLink } = await call<{ emailLink: string }>('POST', '/api/Account/invite', {
      email: username,
      roles: ['Login', 'Download', 'Bookmark'],
      libraries,
      ageRestriction: { ageRating: -1, includeUnknowns: true }, // no restriction
    })
    const [member] = await kavitaUsers.named(username)
    if (!member) throw new Error('Kavita did not keep the invited user')
    created(member.id)
    await confirm(emailLink, member, password)
  },
  /** Adds one library to these users, keeping the ones they have. */
  grant: async (ids: string[], libraryId: number) => {
    const all = await kavita.libraries()
    for (const member of await call<(Member & { libraries: { id: number }[] })[]>('GET', '/api/Users')) {
      if (!ids.includes(String(member.id))) continue
      const theirs = [...member.libraries.map((l) => l.id), libraryId]
      await call('POST', '/api/Library/grant-access', { username: member.username, selectedLibraries: all.filter((l) => theirs.includes(l.id)) })
    }
  },
  setPassword: async (member: Member, password: string) => {
    if (member.isPending) await confirm(await call<string>('GET', `/api/Account/invite-url?userId=${member.id}&withBaseUrl=false`), member, password)
    else await call('POST', '/api/Account/reset-password', { userName: member.username, password, oldPassword: '' })
  },
  // by id: Kavita 0.9 answers 404 to the username this took before
  remove: async ({ id }: Member) => { await call('DELETE', `/api/Users/delete-user?userId=${id}`) },
}
