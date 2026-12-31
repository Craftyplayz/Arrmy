// Kapowarr's API. It takes the key only in the URL (never log one), and wraps every answer in { error, result }.
import { env } from '../env.ts'
import { body, http } from './http.ts'

export function kapowarr(timeout?: number) {
  const call = async <T>(method: string, path: string, data?: unknown): Promise<T> => {
    const url = `${env.KAPOWARR_URL}/api${path}${path.includes('?') ? '&' : '?'}api_key=${encodeURIComponent(env.KAPOWARR_API_KEY ?? '')}`
    const headers: Record<string, string> = data === undefined ? {} : { 'Content-Type': 'application/json' }
    const answer = await body<{ result: T }>(await http('kapowarr', url, { method, headers, body: data === undefined ? undefined : JSON.stringify(data) }, timeout))
    if (!answer || typeof answer !== 'object') throw new Error(`kapowarr ${method} ${path}: not an answer of its API`)
    return answer.result
  }
  return {
    get: <T = unknown>(path: string) => call<T>('GET', path),
    post: <T = unknown>(path: string, data?: unknown) => call<T>('POST', path, data),
    put: <T = unknown>(path: string, data?: unknown) => call<T>('PUT', path, data),
    del: async (path: string) => void (await call('DELETE', path)),
  }
}
