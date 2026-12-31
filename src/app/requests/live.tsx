'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import type { RequestRow } from '../../lib/requests/actions.ts'
import { MEDIA_TYPES, STATUS, when } from './view.ts'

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

function Status({ request: { status, percent, stuckReason, title } }: { request: RequestRow }) {
  return (
    <div className="status" data-status={status}>
      <span>{STATUS[status]}</span>
      {percent !== null && <> <progress max={100} value={percent} aria-label={`${title} downloaded`} /> <span>{percent}%</span></>}
      {stuckReason && <p className="stuck-reason">{stuckReason}</p>}
    </div>
  )
}

export function RequestsTable({ initial }: { initial: RequestRow[] }) {
  const rows = useRequests(initial)
  if (!rows.length) return <p>Nothing has been requested yet.</p>
  return (
    <table className="requests">
      <thead>
        <tr><th scope="col">Title</th><th scope="col">Media Type</th><th scope="col">Requested by</th><th scope="col">Requested</th><th scope="col">Status</th></tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id} data-request={r.id}>
            <th scope="row">
              <Link href={`/requests/${r.id}`}>{r.title}{r.year ? ` (${r.year})` : ''}</Link>
              {r.seasons && <span className="seasons"> Seasons {r.seasons.join(', ')}</span>}
            </th>
            <td>{MEDIA_TYPES[r.mediaType]}</td>
            <td>{r.requestedBy}</td>
            <td><time dateTime={r.requestedAt} suppressHydrationWarning>{when(r.requestedAt)}</time></td>
            <td><Status request={r} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** One Request's status; the rest of the page is fetched again when it changes. */
export function LiveStatus({ initial }: { initial: RequestRow }) {
  const [list] = useState(() => [initial])
  const rows = useRequests(list)
  const request = rows.find((r) => r.id === initial.id)
  const router = useRouter()
  const state = request ? `${request.status} ${request.stuckReason} ${request.seasons}` : 'gone'
  const seen = useRef(state)
  useEffect(() => {
    if (seen.current === state) return
    seen.current = state
    router.refresh()
  }, [state, router])
  return <div role="status"><Status request={request ?? initial} /></div>
}
