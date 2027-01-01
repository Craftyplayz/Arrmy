// The only writes to Audiobookshelf's users: a new user, and the password or the removal of a user Arrmy made. Never add another.
import { env } from '../env.ts'
import { body, http, HttpError } from './http.ts'

type User = { id: string; username: string }

async function call<T>(method: string, path: string, json?: unknown, timeout?: number): Promise<T> {
  const key = process.env.ABS_API_KEY
  if (!key) throw new Error('ABS_API_KEY is not set')
  return body<T>(await http('audiobookshelf', `${env.ABS_URL}${path}`, {
    method,
    headers: { Authorization: `Bearer ${key}`, ...(json === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: json === undefined ? undefined : JSON.stringify(json),
  }, timeout).catch((error) => {
    // both writes carry a password, which the answer could repeat: only the status goes on
    if (json !== undefined && error instanceof HttpError) throw new HttpError(`audiobookshelf ${method} ${path}: ${error.status}`, error.status)
    throw error
  }))
}

export const absUsers = {
  /** Any case: Audiobookshelf would accept "Sam" next to "sam", and then sign in either one as the other. */
  named: async (username: string, timeout?: number) =>
    (await call<{ users: User[] }>('GET', '/api/users', undefined, timeout)).users.filter((u) => u.username.toLowerCase() === username.toLowerCase()),
  create: async (username: string, password: string, created: (id: string) => void) => {
    const { user } = await call<{ user: User }>('POST', '/api/users', {
      username,
      password,
      type: 'user',
      isActive: true, // left out, the user is switched off
      permissions: { download: true, update: false, delete: false, upload: false, accessAllLibraries: true, accessAllTags: true },
    })
    created(user.id)
  },
  setPassword: async ({ id }: User, password: string) => { await call('PATCH', `/api/users/${encodeURIComponent(id)}`, { password }) },
  remove: async ({ id }: User) => { await call('DELETE', `/api/users/${encodeURIComponent(id)}`) },
}
