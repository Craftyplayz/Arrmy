// Mangarr's API. The key goes in a header only.
import { env } from '../env.ts'
import { body, http } from './http.ts'

export function mangarr(timeout?: number) {
  const root = `${env.MANGARR_URL}/api/v1`
  const call = async <T>(method: string, path: string, data?: unknown): Promise<T> => {
    const headers: Record<string, string> = { 'X-Api-Key': env.MANGARR_API_KEY ?? '' }
    if (data !== undefined) headers['Content-Type'] = 'application/json'
    return body<T>(await http('mangarr', root + path, { method, headers, body: data === undefined ? undefined : JSON.stringify(data) }, timeout))
  }
  return {
    get: <T = unknown>(path: string) => call<T>('GET', path),
    post: <T = unknown>(path: string, data?: unknown) => call<T>('POST', path, data),
    put: <T = unknown>(path: string, data?: unknown) => call<T>('PUT', path, data),
    del: async (path: string) => void (await call('DELETE', path)),
  }
}
