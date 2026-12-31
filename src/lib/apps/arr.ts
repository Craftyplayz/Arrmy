import { env } from '../env.ts'
import { body, http } from './http.ts'

export type ArrApp = 'radarr' | 'sonarr' | 'prowlarr'

export function arr(app: ArrApp, timeout?: number) {
  const url = { radarr: env.RADARR_URL, sonarr: env.SONARR_URL, prowlarr: env.PROWLARR_URL }[app]
  const key = { radarr: env.RADARR_API_KEY, sonarr: env.SONARR_API_KEY, prowlarr: env.PROWLARR_API_KEY }[app]
  const root = `${url}/api/${app === 'prowlarr' ? 'v1' : 'v3'}`
  const call = async <T>(method: string, path: string, data?: unknown): Promise<T> => {
    const headers: Record<string, string> = { 'X-Api-Key': key ?? '' }
    if (data !== undefined) headers['Content-Type'] = 'application/json'
    return body<T>(await http(app, root + path, { method, headers, body: data === undefined ? undefined : JSON.stringify(data) }, timeout))
  }
  return {
    get: <T = unknown>(path: string) => call<T>('GET', path),
    post: <T = unknown>(path: string, data?: unknown) => call<T>('POST', path, data),
    put: <T = unknown>(path: string, data?: unknown) => call<T>('PUT', path, data),
    del: async (path: string) => void (await call('DELETE', path)),
  }
}
