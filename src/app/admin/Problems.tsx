import Link from 'next/link'
import { listAccounts } from '../../lib/accounts.ts'
import { type DoctarrRun, runsForProblem } from '../../lib/doctarr/index.ts'
import { shown } from '../../lib/img.ts'
import type { Problem } from '../../lib/problems.ts'
import { requestRow } from '../../lib/requests/store.ts'
import { resolveProblemAction } from '../requests/report-actions.ts'
import { when } from '../requests/view.ts'
import { ActionForm } from '../sign-in/ActionForm.tsx'

const PROBLEM_STATUS = { open: 'Open', doctarr: 'The Doctarr is working on it', 'needs-admin': 'Needs the Admin', resolved: 'Resolved' }
const SOLVED = { true: 'Resolved the Problem', false: 'Did not resolve the Problem', null: 'Not checked yet' }

const Time = ({ at }: { at: string }) => <time dateTime={at}>{when(at)}</time>

function ReportedBy({ detail }: { detail: unknown }) {
  const { by, season, episode } = detail as { by: number; season?: number; episode?: number }
  if (by === undefined) return <p>Noticed by Arrmy.</p>
  return <p>Reported by {listAccounts().find((a) => a.id === by)?.username ?? 'a deleted account'}.{season !== undefined && ` Season ${season}, episode ${episode}.`}</p>
}

/** What the Doctarr did, run by run. Admin only. */
export const Runs = ({ runs }: { runs: DoctarrRun[] }) => (
  <ol className="runs">
    {runs.map((run) => (
      <li key={run.id}>
        <p>
          {run.kind === 'reply' ? 'Reply' : 'Investigation'} of Problem {run.problemId} by {run.model}, <Time at={run.startedAt} />
          {run.endedAt ? <> to <Time at={run.endedAt} />. {SOLVED[`${run.solved}`]}.</> : ', running now.'}
        </p>
        {(['get', 'fix', 'denied'] as const).map((kind) => {
          const steps = run.steps.filter((s) => s.kind === kind)
          return steps.length > 0 && (
            <details key={kind} className={kind}>
              <summary>{{ get: 'Checks', fix: 'Fixes', denied: 'Refused' }[kind]} ({steps.length})</summary>
              <ul className="lines">
                {steps.map((s, i) => (
                  <li key={i}><code>{s.command}</code> {s.ok ? 'worked' : 'failed'} <pre>{s.result}</pre></li>
                ))}
              </ul>
            </details>
          )
        })}
        {run.answer && <p className="answer">{run.answer}</p>}
        {run.error && <p className="bad">{run.error}</p>}
      </li>
    ))}
  </ol>
)

/** Problems that are not resolved, one panel each, with what the Doctarr last said. Admin only. */
export const Cases = ({ problems }: { problems: Problem[] }) => problems.map((p) => {
  const runs = runsForProblem(p.id), answer = runs.findLast((run) => run.answer)?.answer
  const request = p.requestId === null ? null : requestRow(p.requestId)
  return (
    <article key={p.id} className="case" data-status={p.status}>
      {request?.poster ? <img src={shown(request.poster, 'thumb')!} alt={`Poster of ${request.title}`} loading="lazy" decoding="async" /> : <span />}
      <div>
        <p className="meta"><span className={`flag ${p.status === 'resolved' ? '' : 'problem'}`}>{PROBLEM_STATUS[p.status]}</span>Problem {p.id}</p>
        <h3>{p.summary}</h3>
        <p className="muted">
          Opened <Time at={p.openedAt} />
          {p.resolvedAt && <>. Resolved <Time at={p.resolvedAt} />: {p.resolution}</>}
        </p>
      </div>
      <div className="wide">
        {p.kind.startsWith('reported:') && <ReportedBy detail={p.detail} />}
        {answer && <blockquote><b>The Doctarr's answer:</b> {answer}</blockquote>}
        {p.requestId !== null && <Link className="go-see" href={`/requests/${p.requestId}`}>See the Request</Link>}
        <details>
          <summary>Details</summary>
          <pre>{JSON.stringify(p.detail, null, 2)}</pre>
        </details>
        {runs.length ? (
          <details>
            <summary>{runs.length} {runs.length === 1 ? 'run' : 'runs'} by the Doctarr</summary>
            <Runs runs={runs} />
          </details>
        ) : <p className="muted">The Doctarr has not looked at it.</p>}
        {p.status !== 'resolved' && (
          <ActionForm action={resolveProblemAction} submit="Mark as resolved">
            <input type="hidden" name="id" value={p.id} />
          </ActionForm>
        )}
      </div>
    </article>
  )
})

/** Resolved Problems, one line each. Admin only. */
export const Resolved = ({ problems }: { problems: Problem[] }) => (
  <ul className="lines">
    {problems.map((p) => (
      <li key={p.id}>
        <b>{p.summary}.</b> Resolved {p.resolvedAt && <Time at={p.resolvedAt} />}: {p.resolution}.
        {p.requestId !== null && <> <Link href={`/requests/${p.requestId}`}>See the Request</Link></>}
      </li>
    ))}
  </ul>
)
