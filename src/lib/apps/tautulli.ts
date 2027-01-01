// Tautulli's API v2: https://github.com/Tautulli/Tautulli/wiki/Tautulli-API-Reference
import { env } from '../env.ts'
import { body, http, redact } from './http.ts'

export type HistoryRow = {
  row_id: number | null; friendly_name: string; user: string; media_type: string; live?: number
  rating_key: number; grandparent_rating_key: number | ''; parent_media_index: number | ''; media_index: number | ''
  date: number; stopped: number; watched_status: number
  play_duration?: number // seconds, without the pauses
}

/** The key goes in a header, so it is in no URL that could be logged. */
async function call(cmd: string, params: Record<string, string>, timeout?: number): Promise<{ result?: string; message?: string; data?: any }> {
  const response = await http('tautulli', `${env.TAUTULLI_URL}/api/v2?${new URLSearchParams({ cmd, ...params })}`, { headers: { 'X-Api-Key': env.TAUTULLI_API_KEY ?? '' } }, timeout)
  return (await body<{ response?: object }>(response))?.response ?? {}
}

const PAGE = 500

/** Every play that started on or after the day (YYYY-MM-DD), or all of them, newest first. One row per play, none still running. */
export async function tautulliHistory(after?: string): Promise<HistoryRow[]> {
  const rows: HistoryRow[] = []
  for (let start = 0; ; start += PAGE) {
    const answer = await call('get_history', {
      grouping: '0', include_activity: '0', order_column: 'date', order_dir: 'desc', start: String(start), length: String(PAGE), ...(after && { after }),
    })
    const page: HistoryRow[] | undefined = answer.data?.data
    if (answer.result !== 'success' || !page) throw new Error(redact(`tautulli get_history: ${answer.message ?? 'no history in the answer'}`))
    rows.push(...page)
    if (page.length < PAGE) return rows
  }
}

/** The names of the active users, as a play records them; "Local" is Tautulli's own and no person. */
export async function tautulliUsers(): Promise<string[]> {
  const answer = await call('get_users', {}, 5_000) // short: the Accounts panel waits for it
  const users: { friendly_name: string; username: string; is_active: number }[] | undefined = answer.data
  if (answer.result !== 'success' || !users) throw new Error(redact(`tautulli get_users: ${answer.message ?? 'no users in the answer'}`))
  return users.filter((u) => u.is_active).map((u) => u.friendly_name || u.username).filter((name) => name && name !== 'Local')
}

/** A title's ids, like "tmdb://603"; none when Tautulli cannot say, e.g. it was deleted from Plex. */
export const tautulliGuids = async (ratingKey: number): Promise<string[]> => (await call('get_metadata', { rating_key: String(ratingKey) })).data?.guids ?? []
