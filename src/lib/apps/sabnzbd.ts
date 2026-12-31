import { env } from '../env.ts'
import { body, http } from './http.ts'

// Everything is POSTed, so the key and passwords never appear in a URL.
export async function sab<T = unknown>(mode: string, params: Record<string, string> = {}, timeout?: number): Promise<T> {
  const form = new URLSearchParams({ ...params, mode, output: 'json', apikey: env.SABNZBD_API_KEY ?? '' })
  const result = await body<T & { status?: boolean; error?: string }>(await http('sabnzbd', `${env.SABNZBD_URL}/api`, { method: 'POST', body: form }, timeout))
  // SABnzbd reports failures with a 200
  if (typeof result !== 'object' || result.status === false) throw new Error(`sabnzbd ${mode}: ${result?.error ?? String(result)}`)
  return result
}
