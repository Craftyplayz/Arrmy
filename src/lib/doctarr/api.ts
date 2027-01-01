// What the Doctarr's container may ask Arrmy. Every operation is in this table; nothing here deletes anything.
import { createHash, timingSafeEqual } from 'node:crypto'
import { clientOf } from '../auth/rules.ts'
import { audit } from '../audit.ts'
import { discordReady } from '../discord/rest.ts'
import { enqueue } from '../discord/threads.ts'
import { env } from '../env.ts'
import { listProblems, openProblem, resolveProblem, type Problem } from '../problems.ts'
import { getRequest, grabRelease, requestLog, searchAgain, stuck } from '../requests/index.ts'
import { adminAccount, proposeAsk } from './asks.ts'
import { UPDATED_SERVICES, updateDetail, updateProblem, type Container } from './rules.ts'
import { disks, doctarr, finishRun, largestTitles, newReleases, nextJob, releaseMessages } from './run.ts'
import { activeRun, addStep, savedReleases, type Ask } from './store.ts'

export const MIN_TOKEN = 16
const hash = (text: string) => createHash('sha256').update(text).digest()

/** Through the tunnel it does not exist, whatever the token: only the Doctarr's container has business here. */
export function mayCall(headers: Pick<Headers, 'get'>, token = env.DOCTARR_TOKEN): boolean {
  if (!token || token.length < MIN_TOKEN || clientOf(headers).tunnel) return false
  return timingSafeEqual(hash(headers.get('authorization') ?? ''), hash(`Bearer ${token}`))
}

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : null)

/** The Problem of the run that is asking. An answer for any other run is refused. */
function current(data: any): Problem {
  const run = activeRun()
  const problem = run && run.id === data.runId ? listProblems(true).find((p) => p.id === run.problemId) : undefined
  if (!problem) throw new Error('That run is over')
  return problem
}
function requestOf(problem: Problem): number {
  if (problem.requestId === null) throw new Error('This Problem is not about a Request')
  return problem.requestId
}

async function releases(problem: Problem, fresh: boolean) {
  const requestId = requestOf(problem)
  let saved = savedReleases(problem.id)
  if (!saved || fresh) {
    saved = await newReleases(problem.id, requestId)
    // the Admin picks by number, so a new numbering has to be in the thread
    if (problem.status === 'needs-admin' && discordReady()) for (const message of releaseMessages(saved.list)) enqueue(problem.id, message)
  }
  return {
    searchedAt: saved.at,
    releases: saved.list.map((r, i) => ({ number: i + 1, name: r.title, size: r.size, seeders: r.seeders, indexer: r.indexer, quality: r.quality, languages: r.languages, acceptable: r.acceptable, reasons: r.reasons })),
  }
}

/** The outcome of tonight's update of one service. It may be told twice, when the first answer got lost. */
function updated(d: any) {
  if (!UPDATED_SERVICES.includes(d.service)) throw new Error('No such service')
  const result = { service: d.service as string, ok: d.ok === true, from: text(d.from, 100), to: text(d.to, 100), why: text(d.why, 1000), notBack: text(d.notBack, 1000) }
  const problem = updateProblem(result, new Date().toISOString())
  const old = listProblems().find((p) => p.kind === problem.kind)
  const was = old && updateDetail(old)
  if (!result.ok && was && was.to === result.to && was.putBack === problem.detail.putBack) return
  if (old) resolveProblem(old.id, result.ok ? 'A newer version works' : 'A newer version was tried')
  audit('doctarr', `${result.ok ? 'Updated' : 'Could not update'} ${result.service}`, { from: result.from, to: result.to })
  if (!result.ok) openProblem(problem.kind, problem.summary, problem.detail)
}

const OPS: Record<string, (data: any) => unknown> = {
  job: () => nextJob(),
  step: (d) => {
    if (activeRun()?.id !== d.runId || !['get', 'fix', 'denied'].includes(d.kind)) return
    addStep(d.runId, { kind: d.kind, command: text(d.command, 1000) ?? '', ok: d.ok === true, result: text(d.result, 4000) ?? '' })
    if (d.kind === 'fix' && d.ok === true) audit('doctarr', text(d.command, 200) ?? '', { run: d.runId })
  },
  done: (d) => finishRun(Number(d.runId), { sessionId: /^\w[\w-]{0,63}$/.test(d.sessionId) ? d.sessionId : null, answer: text(d.answer, 6000), error: text(d.error, 1000) }),
  report: (d) => {
    doctarr.report = { at: Date.now(), containers: Array.isArray(d.containers) ? (d.containers as Container[]) : null, backup: text(d.backup, 40), updating: d.updating === true }
  },
  update: updated,
  problem: (d) => { const { id, kind, summary, detail, status, openedAt } = current(d); return { id, kind, summary, detail, status, openedAt } },
  request: (d) => { const id = requestOf(current(d)); return { ...getRequest(id), log: requestLog(id, adminAccount()) } },
  releases: (d) => releases(current(d), d.fresh === true),
  stuck: () => stuck(),
  disk: () => disks(),
  titles: () => largestTitles(),
  search: async (d) => { await searchAgain({ ...adminAccount(), username: 'doctarr' }, requestOf(current(d))); return 'Searching again' },
  grab: async (d) => {
    const problem = current(d)
    // a Report is one person's word, and a new file takes the place of the old: the Admin decides
    if (problem.kind.startsWith('reported:')) return proposeAsk(problem.id, 'replace', String(d.number))
    const release = savedReleases(problem.id)?.list[Number(d.number) - 1]
    if (!release) throw new Error(`There is no number ${d.number} in the latest list. See \`get releases\``)
    await grabRelease(requestOf(problem), release)
    return `Sent number ${d.number} to download: ${release.title}`
  },
  ask: (d) => {
    const problem = current(d)
    return proposeAsk(problem.id, d.action as Ask['action'], d.action === 'request' ? String(requestOf(problem)) : String(d.target))
  },
}

export async function doctarrApi(request: Request, op: string): Promise<Response> {
  if (!mayCall(request.headers)) return Response.json({ error: 'Not found' }, { status: 404 })
  doctarr.seen = Date.now()
  if (!Object.hasOwn(OPS, op)) return Response.json({ error: 'No such operation' }, { status: 404 })
  try {
    return Response.json({ result: (await OPS[op]!(await request.json())) ?? null })
  } catch (error) {
    return Response.json({ error: (error as Error).message }, { status: 400 })
  }
}
