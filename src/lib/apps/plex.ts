import { env } from '../env.ts'
import { body, http } from './http.ts'

/** Needs no login and changes nothing. */
export async function plexVersion(timeout?: number): Promise<string | null> {
  const response = await http('plex', `${env.PLEX_URL}/identity`, { headers: { Accept: 'application/json' } }, timeout)
  return (await body<{ MediaContainer?: { version?: string } }>(response)).MediaContainer?.version ?? null
}
