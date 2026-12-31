import { env } from './env.ts'

// The only way to build a link people outside the home network can open. Never a LAN IP.
export function publicUrl(app: string, path = '', domain = env.PUBLIC_DOMAIN): string | null {
  return domain ? `https://${app}.${domain}${path}` : null
}
