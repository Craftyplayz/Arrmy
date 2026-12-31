import { env } from '../env.ts'
import { body, http } from './http.ts'

/** GET /status only: Audiobookshelf is protected, and the Wiring never writes to it. */
export async function audiobookshelfVersion(timeout?: number): Promise<string | null> {
  const response = await http('audiobookshelf', `${env.ABS_URL}/status`, {}, timeout)
  return (await body<{ serverVersion?: string }>(response)).serverVersion ?? null
}
