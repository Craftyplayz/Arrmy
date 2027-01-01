// Which run comes next, and what happens when the Doctarr gives up. Both are decided here, never by Claude.
import { randomBytes } from 'node:crypto'
import { statfs, stat } from 'node:fs/promises'
import { arr } from '../apps/arr.ts'
import { discordReady } from '../discord/rest.ts'
import { answered, enqueue, repliesDue } from '../discord/threads.ts'
import { env } from '../env.ts'
import { listProblems, setProblemStatus, type Problem } from '../problems.ts'
import { publicUrl } from '../publicUrl.ts'
import { hasHistory, lastWatched } from '../requests/history.ts'
import { getRequest, releasesFor } from '../requests/index.ts'
import { closeReplaced, replacementComing } from '../requests/report.ts'
import {
  code, DAILY_REPLIES, daysLeft, decide, FULL_SOON, giveUpReport, investigationPrompt, isDisk, lessons, messages, MODELS, orderReleases, releaseLine, replyPrompt, SETTLE, SILENT_AFTER, size, updateDetail,
  type Container, type Disk, unwatchedFirst,
} from './rules.ts'
import { activeRun, diskSamples, endRun, markSolved, pendingAsks, requestRunsToday, runsForProblem, runsToday, runsUnchecked, savedReleases, saveReleases, setQueued, solvedRuns, startRun, transaction, type DoctarrRun } from './store.ts'

// on globalThis: Next can load this module once for instrumentation and again for routes
const shared = globalThis as { arrmyDoctarr?: { seen: number; report?: { at: number; containers: Container[] | null; backup: string | null; updating: boolean } } }
/** When the Doctarr was last heard of (Arrmy's own start counts), and what it said. */
export const doctarr = (shared.arrmyDoctarr ??= { seen: Date.now() })

const nonce = () => randomBytes(8).toString('hex')
const day = (at: string) => new Date(at).toLocaleDateString('en-GB', { dateStyle: 'medium' })

function decision(problem: Problem, runs: DoctarrRun[], now = Date.now()) {
  const last = runs.at(-1)
  const investigations = runs.filter((r) => r.kind === 'investigation')
  const gotOneMoving = !!last?.steps.some((s) => s.kind === 'fix' && s.ok && /^fix (grab|search)\b/.test(s.command))
  return decide({
    kind: problem.kind,
    tries: investigations.length,
    lastEndedAt: last?.endedAt ? Date.parse(last.endedAt) : null,
    runsToday: runsToday('investigation', now),
    requestRunsToday: requestRunsToday(now),
    aboutRequest: problem.requestId !== null,
    asking: pendingAsks(problem.id, now).length > 0,
    moving: gotOneMoving && problem.requestId !== null && (getRequest(problem.requestId)?.status === 'downloading' || replacementComing(problem)),
    putBack: updateDetail(problem)?.putBack === true,
    silent: now - doctarr.seen > SILENT_AFTER,
    now,
  })
}

export type Job = { runId: number; problemId: number; model: string; prompt: string; freshPrompt: string; resume: string | null }

/** Called by the Doctarr when it has nothing to do. Starts the run it returns. */
export function nextJob(): Job | null {
  const lost = activeRun()
  if (lost) {
    endRun(lost.id, { sessionId: null, answer: null, error: 'The Doctarr stopped in the middle of this run' })
    setBack(lost.problemId)
  }
  closeReplaced()
  const problems = listProblems()
  const fresh = (p: Problem, runs: DoctarrRun[]) => investigationPrompt(p, p.requestId === null ? null : getRequest(p.requestId), runs, nonce(), lessons(solvedRuns(p.kind, p.id)))

  // the Admin is waiting for an answer: that goes first
  for (const problem of problems.filter((p) => p.status === 'needs-admin')) {
    const replies = repliesDue(problem.id)
    if (!replies.length) continue
    if (runsToday('reply') >= DAILY_REPLIES) {
      answered(replies, 0)
      enqueue(problem.id, `I have answered ${DAILY_REPLIES} messages in the last 24 hours, which is the limit. Write again tomorrow.`)
      continue
    }
    const runs = runsForProblem(problem.id)
    const model = MODELS.at(-1)!
    const runId = startRun(problem.id, 'reply', model)
    answered(replies, runId)
    const prompt = replyPrompt(replies.map((r) => r.text), nonce())
    return { runId, problemId: problem.id, model, prompt, freshPrompt: `${fresh(problem, runs)}\n\n${prompt}`, resume: runs.findLast((r) => r.sessionId)?.sessionId ?? null }
  }
  // the stack itself first, because Requests depend on it; then oldest first (listProblems is newest first)
  const open = problems.filter((p) => p.status === 'open' || p.status === 'doctarr').reverse()
  for (const problem of [...open.filter((p) => p.requestId === null), ...open.filter((p) => p.requestId !== null)]) {
    const runs = runsForProblem(problem.id)
    const next = decision(problem, runs)
    if (typeof next === 'string' || 'giveUp' in next) continue
    const runId = startRun(problem.id, 'investigation', next.model)
    setProblemStatus(problem.id, 'doctarr')
    const prompt = fresh(problem, runs)
    return { runId, problemId: problem.id, model: next.model, prompt, freshPrompt: prompt, resume: null }
  }
  return null
}

/** Between runs a Problem is open again, unless it already went to the Admin. */
function setBack(problemId: number, problems = listProblems()) {
  if (problems.find((p) => p.id === problemId)?.status === 'doctarr') setProblemStatus(problemId, 'open')
}

export function finishRun(runId: number, end: { sessionId: string | null; answer: string | null; error: string | null }) {
  const run = activeRun()
  if (run?.id !== runId || !endRun(runId, end)) return // a repeated report
  const problems = listProblems(true), problem = problems.find((p) => p.id === run.problemId)
  setBack(run.problemId, problems)
  if (run.kind !== 'reply' || !problem) return
  transaction(() => {
    for (const text of messages([end.answer ? `**What it thinks:**\n${end.answer}` : `I could not finish that: ${code(end.error ?? 'no answer', 300)}`])) enqueue(run.problemId, text)
    queueAsks(run.problemId)
  })
}

function queueAsks(problemId: number) {
  for (const ask of pendingAsks(problemId).filter((a) => !a.queued)) {
    enqueue(problemId, ask.text, ask.id)
    setQueued(ask.id)
  }
}

/** Searches, orders and numbers. "Number 4" means this list until the next one. */
export async function newReleases(problemId: number, requestId: number) {
  saveReleases(problemId, orderReleases(await releasesFor(requestId)))
  return savedReleases(problemId)!
}
export const releaseMessages = (list: Parameters<typeof releaseLine>[0][]) =>
  messages([list.length ? '**Every release found.** Reply with a number to download it:' : 'No release was found for it anywhere.', ...list.map(releaseLine)])

/** lastWatched is left out while no watch history is recorded. */
export type Title = { type: 'movie' | 'show'; id: number; title: string; year: number; bytes: number; added?: string; lastWatched?: string | null }
/** The largest titles, the longest unwatched of them first. */
export async function largestTitles(count = 20): Promise<Title[]> {
  type App = { id: number; title: string; year: number; added?: string }
  const [movies, shows] = await Promise.all([
    arr('radarr').get<(App & { tmdbId?: number; sizeOnDisk: number })[]>('/movie'),
    arr('sonarr').get<(App & { tvdbId?: number; statistics?: { sizeOnDisk: number } })[]>('/series'),
  ])
  const known = hasHistory()
  const title = ({ type, t, bytes, externalId = 0 }: { type: Title['type']; t: App; bytes: number; externalId?: number }): Title => {
    const at = known ? lastWatched(type === 'movie' ? 'movie' : 'tv', externalId) : null
    return { type, id: t.id, title: t.title, year: t.year, bytes, added: t.added, ...(known && { lastWatched: at ? new Date(at).toISOString() : null }) }
  }
  // watch history is only looked up for the ones that are listed
  const largest = [
    ...movies.map((m) => ({ type: 'movie' as const, t: m, bytes: m.sizeOnDisk, externalId: m.tmdbId })),
    ...shows.map((s) => ({ type: 'show' as const, t: s, bytes: s.statistics?.sizeOnDisk ?? 0, externalId: s.tvdbId })),
  ].filter((t) => t.bytes).sort((a, b) => b.bytes - a.bytes).slice(0, count)
  return unwatchedFirst(largest.map(title))
}

/** The media disk, and the settings disk when it is another one. */
export async function disks(): Promise<Disk[]> {
  const read = async (name: Disk['name'], path: string) => {
    try {
      const { bavail, blocks, bsize } = await statfs(path)
      return { name, dev: (await stat(path)).dev, free: bavail * bsize, total: blocks * bsize }
    } catch { return null }
  }
  const [data, config] = await Promise.all([read('data', '/data'), read('config', '/config')])
  return [data, config?.dev === data?.dev ? null : config].flatMap((d) => (d ? [{ name: d.name, free: d.free, total: d.total }] : []))
}

/** Each disk in words for the Admin page; soon: it is full within two weeks at the rate it fills. */
export async function diskForecast(now = Date.now()): Promise<{ name: Disk['name']; says: string; soon: boolean; free: number; total: number }[]> {
  return (await disks()).map((d) => {
    const left = daysLeft(diskSamples(d.name), now)
    const rate = left === undefined ? 'Too few days of readings to say when it is full.' : left === null ? 'It is not filling up.' : `Full in about ${left} ${left === 1 ? 'day' : 'days'} at the rate of the last two weeks.`
    return { name: d.name, free: d.free, total: d.total, says: `The ${d.name === 'data' ? 'media' : 'settings'} disk has ${size(d.free)} free of ${size(d.total)}. ${rate}`, soon: typeof left === 'number' && left < FULL_SOON }
  })
}

/** Tells the Admin, once, in one thread. Messages are queued with the new status, so a restart neither loses nor repeats them. */
async function giveUp(problem: Problem, why: string) {
  const runs = runsForProblem(problem.id)
  const last = runs.at(-1)
  const extra: string[] = []
  if (discordReady() && problem.requestId !== null) {
    try {
      extra.push(...releaseMessages((await newReleases(problem.id, problem.requestId)).list))
    } catch (error) {
      extra.push(`The release list could not be made: ${code((error as Error).message, 300)}`)
    }
  }
  if (discordReady() && isDisk(problem.kind)) {
    const titles = await largestTitles().catch(() => [])
    extra.push(...messages([
      hasHistory() ? '**The titles using the most space**, the longest unwatched first. Delete from the top. Downloads carry on.'
        : '**The titles using the most space.** No watch history is recorded, so this is by size only. Downloads carry on.',
      ...titles.map((t) => `- ${code(`${t.title} (${t.year})`)} ${size(t.bytes)}${t.lastWatched === undefined ? '' : t.lastWatched ? `, last watched ${day(t.lastWatched)}` : ', never watched'}`),
    ]))
  }
  if (!listProblems().some((p) => p.id === problem.id)) return // solved while the list was made
  const report = giveUpReport({
    mention: `<@${env.DISCORD_ADMIN_ID}>`, summary: problem.summary, why, steps: [...(updateDetail(problem)?.steps ?? []), ...runs.flatMap((r) => r.steps)], answer: last?.answer ?? null, error: last?.error ?? null,
    link: publicUrl('arrmy', problem.requestId === null ? '/admin' : `/requests/${problem.requestId}`),
  })
  transaction(() => {
    if (discordReady()) {
      for (const text of [...messages(report), ...extra]) enqueue(problem.id, text)
      queueAsks(problem.id)
    }
    setProblemStatus(problem.id, 'needs-admin')
  })
}

/** Everything that is due apart from the runs themselves. */
export async function review() {
  closeReplaced()
  const active = activeRun()?.problemId
  for (const problem of listProblems().filter((p) => p.status !== 'needs-admin' && p.id !== active)) {
    const next = decision(problem, runsForProblem(problem.id))
    if (typeof next === 'object' && 'giveUp' in next) await giveUp(problem, next.giveUp)
  }
  const unchecked = runsUnchecked()
  const all = unchecked.length ? listProblems(true) : []
  for (const run of unchecked) {
    const problem = all.find((p) => p.id === run.problemId)
    if (!problem || problem.status === 'resolved') markSolved(run.id, !!problem)
    else if (Date.now() - run.endedAt > SETTLE) markSolved(run.id, false)
  }
}
