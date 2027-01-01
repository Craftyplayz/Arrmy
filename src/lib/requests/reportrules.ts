// The three faults a Requester can report, and what may be reported. Without I/O.
// A Report is made of these words, the title and numbers only: a Requester's own words must never reach the Doctarr's prompt.
import type { MediaType } from './rules.ts'

export const CHOICES = {
  wrong: 'The wrong film or episode',
  sound: 'No sound or the wrong language',
  playback: 'It stops or will not play',
}
export type Choice = keyof typeof CHOICES

/** Reports an account may open in 24 hours: each can cost Doctarr runs. */
export const MAX_REPORTS = 3
export const TOO_MANY = `You have reported ${MAX_REPORTS} faults in the last 24 hours, which is the limit. Try again tomorrow.`
export const atCap = (opened: number) => opened >= MAX_REPORTS

export type Reported = { choice: Choice; season?: number; episode?: number }

const small = (value: unknown) => (typeof value === 'string' && /^[1-9]\d{0,3}$/.test(value) ? Number(value) : null)

/** The Report to open, or why there is none. seasons: those of the Request, null when not known. */
export function parseReport(request: { mediaType: MediaType; available: boolean; seasons: number[] | null }, choice: unknown, season: unknown, episode: unknown): Reported | string {
  if (request.mediaType !== 'movie' && request.mediaType !== 'tv') return 'Only a movie or a show can be reported.'
  if (!request.available) return 'It is not Available yet, so there is nothing to report.'
  if (typeof choice !== 'string' || !Object.hasOwn(CHOICES, choice)) return 'Choose what is wrong.'
  if (request.mediaType === 'movie') return { choice: choice as Choice }
  const s = small(season), e = small(episode)
  if (s === null || e === null) return 'Give the season and the episode as numbers.'
  if (request.seasons && !request.seasons.includes(s)) return `Season ${s} is not part of this Request.`
  return { choice: choice as Choice, season: s, episode: e }
}

const inWords = ({ choice }: Reported) => CHOICES[choice].replace(/^./, (c) => c.toLowerCase())
const part = ({ season, episode }: Reported) => (season === undefined ? '' : ` season ${season}, episode ${episode}`)

export const summaryOf = (report: Reported, title: string) => `Reported for ${title}${part(report)}: ${inWords(report)}`
/** For the Request Log, which every Requester sees. */
export const logLabel = (report: Reported, who: string) => `${who} reported a fault: ${inWords(report)}${part(report) && ` (${part(report).trim()})`}`
