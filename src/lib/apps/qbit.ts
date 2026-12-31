import { env } from '../env.ts'
import { body, http, HttpError } from './http.ts'

let cookie: string | undefined

async function login(timeout?: number) {
  const response = await http('qbittorrent', `${env.QBIT_URL}/api/v2/auth/login`, {
    method: 'POST',
    body: new URLSearchParams({ username: 'admin', password: env.QBIT_PASSWORD ?? '' }),
  }, timeout)
  // 5.x answers 204; older versions answered 200 "Fails." to a wrong password
  if ((await response.text()) === 'Fails.') throw new HttpError('qbittorrent: wrong password', 401)
  cookie = response.headers.getSetCookie()[0]?.split(';')[0] ?? ''
}

async function call<T>(path: string, init: RequestInit, timeout?: number): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    if (cookie === undefined) await login(timeout)
    try {
      return await body<T>(await http('qbittorrent', `${env.QBIT_URL}/api/v2${path}`, { ...init, headers: { Cookie: cookie! } }, timeout))
    } catch (error) {
      if (attempt || !(error instanceof HttpError) || error.status !== 403) throw error
      cookie = undefined // the session expired, or qBittorrent restarted
    }
  }
}

export const qbit = {
  get: <T = unknown>(path: string, params?: Record<string, string>, timeout?: number) =>
    call<T>(params ? `${path}?${new URLSearchParams(params)}` : path, {}, timeout),
  post: <T = unknown>(path: string, form?: Record<string, string>) =>
    call<T>(path, { method: 'POST', body: new URLSearchParams(form) }),
}
