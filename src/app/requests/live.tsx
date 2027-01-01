'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import type { RequestRow } from '../../lib/requests/actions.ts'
import type { LogStep } from '../../lib/requests/rules.ts'
import { STATUS, titleLine, tracker, when, whenShort } from './view.ts'

/** The Requests, read again every 5 seconds while the tab is visible. */
function useRequests(initial: RequestRow[]) {
  const [rows, setRows] = useState(initial)
  useEffect(() => setRows(initial), [initial])
  useEffect(() => {
    let busy = false
    const read = async () => {
      if (busy || document.visibilityState !== 'visible') return
      busy = true
      try {
        const response = await fetch('/api/requests', { cache: 'no-store' })
        if (response.ok) setRows(await response.json())
      } catch {
        // offline for a moment: the next reading catches up
      }
      busy = false
    }
    const timer = setInterval(read, 5000)
    document.addEventListener('visibilitychange', read)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', read)
    }
  }, [])
  return rows
}

/** The status in words, with a bar while it downloads. */
function Status({ request: { status, percent, left, stuckReason, waiting, title } }: { request: RequestRow }) {
  return (
    <>
      <p className={`state st-${status}`}><span>{STATUS[status]}</span>{percent !== null && <span className="pc">{percent}%</span>}</p>
      {percent !== null && <progress max={100} value={percent} aria-label={`Downloading ${title}`}>{percent}%</progress>}
      {left && !stuckReason && <p className="muted">{left}</p>}
      {stuckReason ? <p className="stuck-note">{stuckReason}</p> : waiting && <p className="muted">{waiting}</p>}
    </>
  )
}

export function RequestsTable({ initial }: { initial: RequestRow[] }) {
  const rows = useRequests(initial)
  if (!rows.length) return <div className="none"><p>Nothing has been requested yet.</p><Link className="btn go" href="/">Search for a title</Link></div>
  return (
    <ol className="rows">
      {rows.map((r) => (
        <li key={r.id} className="row" data-request={r.id}>
          {r.poster ? <img src={r.poster} alt="" loading="lazy" /> : <span />}
          <div className="info">
            <h2><Link href={`/requests/${r.id}`}>{r.title}{r.year ? ` (${r.year})` : ''}</Link></h2>
            <p>{titleLine(r)}</p>
            <p className="when">Requested by {r.requestedBy}</p>
            <p className="when"><time dateTime={r.requestedAt} suppressHydrationWarning>{when(r.requestedAt)}</time></p>
          </div>
          <div className="is"><Status request={r} /></div>
        </li>
      ))}
    </ol>
  )
}

/** One Request's status and its four stages; the rest of the page is fetched again when it changes. */
export function LiveStatus({ initial, steps }: { initial: RequestRow; steps: Pick<LogStep, 'kind' | 'startedAt'>[] }) {
  const [list] = useState(() => [initial])
  const rows = useRequests(list)
  const found = rows.find((r) => r.id === initial.id), request = found ?? initial
  const router = useRouter()
  const state = found ? `${request.status} ${request.stuckReason} ${request.seasons} ${request.books?.available} ${request.books?.total} ${request.albums?.available} ${request.albums?.total} ${request.chapters?.available} ${request.chapters?.total} ${request.waiting}` : 'gone'
  const seen = useRef(state)
  useEffect(() => {
    if (seen.current === state) return
    seen.current = state
    router.refresh()
  }, [state, router])
  return (
    <section className="now" aria-label="Status">
      <div role="status"><Status request={request} /></div>
      <ol className="track" aria-label="Steps of this Request">
        {tracker(request, steps).map((stage) => (
          <li key={stage.name} className={stage.state === 'current' ? undefined : stage.state} aria-current={stage.state === 'current' ? 'step' : undefined}>
            <b>{stage.name}</b>
            {stage.state === 'done' && <span className="sr">Done, </span>}
            <span suppressHydrationWarning>{stage.percent !== null ? `${stage.percent}%` : stage.at ? whenShort(stage.at) : stage.state === 'done' ? '' : 'Not yet'}</span>
          </li>
        ))}
      </ol>
      <p className="by">Requested by {request.requestedBy} on <time dateTime={request.requestedAt} suppressHydrationWarning>{when(request.requestedAt)}</time></p>
    </section>
  )
}
