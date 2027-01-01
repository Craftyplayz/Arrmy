import { env } from '../env.ts'
import { body, http } from './http.ts'

async function call<T>(path: string, init: RequestInit, timeout?: number) {
  return body<T>(await http('bazarr', `${env.BAZARR_URL}/api${path}`, { ...init, headers: { 'X-API-KEY': env.BAZARR_API_KEY ?? '' } }, timeout))
}

export const bazarr = {
  get: <T = unknown>(path: string, timeout?: number) => call<T>(path, {}, timeout),
  post: <T = unknown>(path: string, form: URLSearchParams) => call<T>(path, { method: 'POST', body: form }),
  patch: <T = unknown>(path: string, form: URLSearchParams) => call<T>(path, { method: 'PATCH', body: form }),
}
