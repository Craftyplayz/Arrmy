// A Requester's Report on an Available Request: opening it, and following the release the Doctarr gets in its place.
import type { Account } from '../accounts.ts'
import { audit } from '../audit.ts'
import { db } from '../db.ts'
import { openProblem, type Problem } from '../problems.ts'
import { atCap, logLabel, parseReport, summaryOf, TOO_MANY } from './reportrules.ts'
import { logMoment, requestRow, seasonsOf } from './store.ts'

const DAY = 86_400_000

/** Throws with the reason in plain words. False when one is already open for the same fault, which is left as it is. */
export function report(account: Account, id: number, choice: unknown, season: unknown, episode: unknown): boolean {
  const r = requestRow(id)
  if (!r || r.removing) throw new Error('That Request is not known.')
  const parsed = parseReport({ mediaType: r.media_type, available: r.available_at !== null, seasons: seasonsOf(r) }, choice, season, episode)
  if (typeof parsed === 'string') throw new Error(parsed)
  const kind = `reported:${parsed.choice}`
  // shortcut: one open Report per fault and title, so a second episode with the same fault is not noted; one kind per episode when that happens
  if (db().prepare("SELECT 1 FROM problems WHERE kind = ? AND request_id = ? AND status <> 'resolved'").get(kind, id)) return false
  const { opened } = db().prepare("SELECT count(*) AS opened FROM problems WHERE kind LIKE 'reported:%' AND opened_at > ? AND json_extract(detail, '$.by') = ?")
    .get(Date.now() - DAY, account.id) as { opened: number }
  if (atCap(opened)) throw new Error(TOO_MANY)
  openProblem(kind, summaryOf(parsed, r.title), { season: parsed.season, episode: parsed.episode, by: account.id }, id)
  audit(account.username, 'Reported a fault', { request: id, title: r.title, ...parsed })
  logMoment(id, 'report', logLabel(parsed, account.role === 'admin' ? 'The Admin' : account.username))
  return true
}

// A Report is closed by the import of what the Doctarr grabbed for it, not by any download that moves:
// a followed show gets new episodes meanwhile, and Radarr or Sonarr can refuse a file that is no upgrade.

/** Right after the Doctarr's grab: notes which download is to replace the faulty file. */
export function noteReplacement(problem: Problem): void {
  if (!problem.kind.startsWith('reported:')) return
  db().prepare("UPDATE problems SET detail = json_set(detail, '$.download', (SELECT max(id) FROM downloads WHERE request_id = problems.request_id)) WHERE id = ?").run(problem.id)
}

/** An Available Request never reads as downloading, so this is how a run knows to wait. */
export const replacementComing = (problem: Problem): boolean =>
  !!db().prepare("SELECT 1 FROM downloads WHERE id = ? AND state IN ('grabbing', 'active', 'removing')").get((problem.detail as { download?: number } | null)?.download ?? 0)

export function closeReplaced(): void {
  db().prepare(`UPDATE problems SET status = 'resolved', resolved_at = ?, resolution = 'A new file was imported'
    WHERE kind LIKE 'reported:%' AND status <> 'resolved'
    AND EXISTS (SELECT 1 FROM downloads d WHERE d.id = json_extract(problems.detail, '$.download') AND d.request_id = problems.request_id AND d.state = 'imported')`).run(Date.now())
}
