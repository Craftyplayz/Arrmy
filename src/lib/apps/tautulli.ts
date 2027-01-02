// Tautulli's API v2: https://github.com/Tautulli/Tautulli/wiki/Tautulli-API-Reference
import { env } from '../env.ts'
import { body, http, redact } from './http.ts'

export type HistoryRow = {
  row_id: number | null; friendly_name: string; user: string; media_type: string; live?: number
  rating_key: number; grandparent_rating_key: number | ''; parent_media_index: number | ''; media_index: number | ''
  date: number; stopped: number; watched_status: number
  play_duration?: number // seconds, without the pauses
  started?: number; full_title?: string; title?: string; grandparent_title?: string; year?: number | ''
  thumb?: string; platform?: string; player?: string; transcode_decision?: string
}

/** One stream as Plex plays it now. Numbers come as strings. */
export type Stream = {
  friendly_name?: string; user?: string; media_type?: string; full_title?: string; title?: string; grandparent_title?: string
  parent_media_index?: string; media_index?: string; year?: string; thumb?: string; grandparent_thumb?: string
  state?: string; progress_percent?: string; duration?: string; view_offset?: string
  player?: string; platform?: string; product?: string; transcode_decision?: string; stream_video_full_resolution?: string
  video_full_resolution?: string; bandwidth?: string; location?: string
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
    }, 20_000)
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

/** What Plex plays now. Short: the Dashboard waits for it. */
export async function tautulliActivity(): Promise<Stream[]> {
  const answer = await call('get_activity', {}, 5_000)
  if (answer.result !== 'success') throw new Error(redact(`tautulli get_activity: ${answer.message ?? 'no answer'}`))
  return answer.data?.sessions ?? []
}

export type Added = { media_type: string; title: string; parent_title?: string; grandparent_title?: string; year?: string; thumb?: string; parent_thumb?: string; grandparent_thumb?: string; added_at?: string }
export const tautulliAdded = async (count: number): Promise<Added[]> =>
  (await call('get_recently_added', { count: String(count) }, 5_000)).data?.recently_added ?? []

/** Plays by the picture's resolution over these days, like { "1080p": 78 }. */
export async function tautulliResolutions(days: number): Promise<Record<string, number>> {
  const data: { categories?: string[]; series?: { data: number[] }[] } = (await call('get_plays_by_source_resolution', { time_range: String(days) }, 5_000)).data ?? {}
  return Object.fromEntries((data.categories ?? []).map((name, i) => [name, (data.series ?? []).reduce((sum, s) => sum + (s.data[i] ?? 0), 0)]))
}

/** A title's ids, like "tmdb://603"; none when Tautulli cannot say, e.g. it was deleted from Plex. */
export const tautulliGuids = async (ratingKey: number): Promise<string[]> => (await call('get_metadata', { rating_key: String(ratingKey) })).data?.guids ?? []
