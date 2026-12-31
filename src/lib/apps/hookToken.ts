import { createHmac } from 'node:crypto'
import { env } from '../env.ts'

/** What Radarr and Sonarr put in the webhook's URL, so the hook can tell it is them. */
export function hookToken(): string {
  if (!env.SESSION_SECRET) throw new Error('SESSION_SECRET is not set')
  return createHmac('sha256', env.SESSION_SECRET).update('arr-hook').digest('base64url')
}
