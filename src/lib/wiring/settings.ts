import { createHmac } from 'node:crypto'
import { db } from '../db.ts'
import { env } from '../env.ts'

export const getSetting = (key: string): string | undefined =>
  db().prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value as string | undefined

export const setSetting = (key: string, value: string): void =>
  void db().prepare('INSERT INTO settings VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, value)

export function adminLogin() {
  const { ADMIN_USERNAME: username, ADMIN_PASSWORD: password } = env
  if (!username || !password) throw new Error('ADMIN_USERNAME and ADMIN_PASSWORD are not set')
  return { username, password }
}

/** Kept in settings to remember which password an app was given, without keeping the password. */
export function mark(password: string): string {
  if (!env.SESSION_SECRET) throw new Error('SESSION_SECRET is not set')
  return createHmac('sha256', env.SESSION_SECRET).update(`login:${password}`).digest('base64url')
}

/** True once a day: when key was last stamped over 24 hours ago, or never. */
export const dayPassed = (key: string): boolean => Date.now() - Date.parse(getSetting(key) ?? '1970-01-01') >= 86_400_000
export const stamp = (key: string): void => setSetting(key, new Date().toISOString())
