'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useDeferredValue, useEffect, useRef, useState } from 'react'
import type { RequestRow } from '../../lib/requests/actions.ts'
import type { LogStep, MediaType } from '../../lib/requests/rules.ts'
import { ActionForm } from '../sign-in/ActionForm.tsx'
import { searchAgainAction } from './actions.ts'
import type { ListedRequest } from './list.ts'
import { MEDIA_TYPES, STATUS, titleLine, tracker, when, whenDay, whenShort } from './view.ts'

type Steps = Pick<LogStep, 'kind' | 'startedAt'>[]

/** The Requests, read again every 5 seconds while the tab is visible, every 30 while all are Available. id: only that Request. */
function useRequests<R extends RequestRow>(initial: R[], id?: number) {
  const [rows, setRows] = useState(initial)
  useEffect(() => setRows(initial), [initial])
  useEffect(() => {
    let busy = false, last = '', tag = '', at = 0, idle = initial.every((r) => r.status === 'available')
    const read = async () => {
      if (busy || document.visibilityState !== 'visible') return
      busy = true
      at = Date.now()
      try {
        const response = await fetch(id === undefined ? '/api/requests' : `/api/requests?id=${id}`, { cache: 'no-store', headers: tag ? { 'If-None-Match': tag } : undefined })
        // the same answer as last time (a 304 says so) changes nothing: every card would render again for it
        const text = response.ok ? await response.text() : last
        if (response.ok) tag = response.headers.get('ETag') ?? ''
        if (text !== last) {
          const rows: R[] = JSON.parse((last = text))
          idle = rows.every((r) => r.status === 'available')
          setRows(rows)
        }
      } catch {
        // offline for a moment: the next reading catches up
      }
      busy = false
    }
    const timer = setInterval(() => void ((!idle || Date.now() - at >= 30_000) && read()), 5000)
    document.addEventListener('visibilitychange', read)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', read)
    }
  }, [id])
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

/** Requested, Found, Downloading, Available. */
function Track({ request, steps }: { request: RequestRow; steps: Steps }) {
  return (
    <ol className="track" aria-label="Steps of this Request">
      {tracker(request, steps).map((stage) => (
        <li key={stage.name} className={stage.state === 'current' ? undefined : stage.state} aria-current={stage.state === 'current' ? 'step' : undefined}>
          <b>{stage.name}</b>
          {stage.state === 'done' && <span className="sr">Done, </span>}
          <span suppressHydrationWarning>{stage.percent !== null ? `${stage.percent}%` : stage.at ? whenShort(stage.at) : stage.state === 'done' ? '' : 'Not yet'}</span>
        </li>
      ))}
    </ol>
  )
}

/** The poster, title and who asked: the top of every card. */
function Head({ request: r }: { request: RequestRow }) {
  return (
    <>
      {r.poster ? <img src={r.poster} alt="" loading="lazy" /> : <span />}
      <div className="info">
        <h3><Link prefetch={false} href={`/requests/${r.id}`}>{r.title}{r.year ? ` (${r.year})` : ''}</Link></h3>
        <p>{titleLine(r)}</p>
        <p className="when">Requested by {r.requestedBy}, <time dateTime={r.requestedAt} suppressHydrationWarning>{when(r.requestedAt)}</time></p>
      </div>
    </>
  )
}

const SHELF = 12

export function RequestsTable({ initial, me, admin }: { initial: ListedRequest[]; me: string; admin: boolean }) {
  const rows = useRequests(initial)
  const [mine, setMine] = useState(false), [kind, setKind] = useState<MediaType | null>(null), [find, setFind] = useState(''), [all, setAll] = useState(false)
  // the field shows each key at once; the cards follow when the browser has a moment
  const sought = useDeferredValue(find)
  if (!rows.length) return <div className="none"><p>Nothing has been requested yet.</p><Link className="btn go" href="/">Search for a title</Link></div>

  const kinds = (Object.keys(MEDIA_TYPES) as MediaType[]).filter((k) => rows.some((r) => r.mediaType === k))
  const term = sought.trim().toLowerCase()
  const shown = rows.filter((r) => (!mine || r.requestedBy === me) && (!kind || r.mediaType === kind) && r.title.toLowerCase().includes(term))
  const stuck = shown.filter((r) => r.stuckReason), going = shown.filter((r) => !r.stuckReason && r.status !== 'available')
  const done = shown.filter((r) => !r.stuckReason && r.status === 'available').sort((a, b) => (b.availableAt ?? '').localeCompare(a.availableAt ?? ''))

  return (
    <>
      <p className="tally">
        <b className="st-downloading">{going.length} on the way</b> · <b className="st-stuck">{stuck.length} Stuck</b> · <b className="st-available">{done.length} Available</b>
      </p>
      <div className="filters">
        <div className="seg" role="group" aria-label="Whose Requests">
          <button type="button" aria-pressed={!mine} onClick={() => setMine(false)}>Everyone</button>
          <button type="button" aria-pressed={mine} onClick={() => setMine(true)}>Mine</button>
        </div>
        <div className="kinds" role="group" aria-label="Media Type">
          <button type="button" aria-pressed={!kind} onClick={() => setKind(null)}>All</button>
          {kinds.map((k) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>{MEDIA_TYPES[k]}</button>)}
        </div>
        <input type="search" aria-label="Find a Request" placeholder="Find a Request" value={find} onChange={(e) => setFind(e.target.value)} />
      </div>

      {!shown.length && <p className="group muted" role="status">No Request matches.</p>}

      {stuck.length > 0 && (
        <section className="group" aria-labelledby="g-stuck">
          <h2 id="g-stuck" className="st-stuck">{admin ? 'Needs a look' : 'Stuck'} <span>{stuck.length}</span></h2>
          <ul className="rcards">
            {stuck.map((r) => (
              <li key={r.id} className="rcard stuck" data-request={r.id}>
                <Head request={r} />
                {/* a Requester's reason is only "notify the Admin": requestFor() saw to that */}
                <p className="why">{r.stuckReason}</p>
                {admin && (
                  <div className="acts">
                    <ActionForm action={searchAgainAction} submit={r.mediaType === 'podcast' ? 'Try again' : 'Search again'}><input type="hidden" name="id" value={r.id} /></ActionForm>
                    <Link className="btn" href={`/requests/${r.id}`}>Open the log</Link>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {going.length > 0 && (
        <section className="group" aria-labelledby="g-going">
          <h2 id="g-going">On the way <span>{going.length}</span></h2>
          <ul className="rcards">
            {going.map((r) => (
              <li key={r.id} className="rcard" data-request={r.id}>
                <Head request={r} />
                <Track request={r} steps={r.steps ?? []} />
                <div className="is"><Status request={r} /></div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {done.length > 0 && (
        <section className="group" aria-labelledby="g-done">
          <h2 id="g-done" className="st-available">Available <span>{done.length}</span></h2>
          <ul className="rshelf">
            {done.slice(0, all ? undefined : SHELF).map((r) => (
              <li key={r.id} data-request={r.id}>
                {r.poster ? <img src={r.poster} {...(r.small && { srcSet: `${r.small} 342w, ${r.poster} 500w`, sizes: '(min-width: 450px) 180px, 43vw' })} alt="" loading="lazy" decoding="async" /> : <span />}
                <h3><Link prefetch={false} href={`/requests/${r.id}`}>{r.title}{r.year ? ` (${r.year})` : ''}</Link></h3>
                <p>{titleLine(r)}</p>
                {r.availableAt && <p className="st-available">Since <time dateTime={r.availableAt} suppressHydrationWarning>{whenDay(r.availableAt)}</time></p>}
              </li>
            ))}
          </ul>
          {!all && done.length > SHELF && <button type="button" className="btn show-all" onClick={() => setAll(true)}>Show all {done.length}</button>}
        </section>
      )}
    </>
  )
}

/** One Request's status and its four stages; the rest of the page is fetched again when it changes. */
export function LiveStatus({ initial, steps }: { initial: RequestRow; steps: Steps }) {
  const [list] = useState(() => [initial])
  const rows = useRequests(list, initial.id)
  const found = rows.find((r) => r.id === initial.id), request = found ?? initial
  const router = useRouter()
  // without the numbers of the reason: "stalled at 40%, 3 seeders" changes all the time, and the page need not be fetched again for it
  const state = found ? `${request.status} ${request.stuckReason?.replace(/\d+/g, '')} ${request.seasons} ${request.books?.available} ${request.books?.total} ${request.albums?.available} ${request.albums?.total} ${request.chapters?.available} ${request.chapters?.total} ${request.waiting}` : 'gone'
  const seen = useRef(state)
  useEffect(() => {
    if (seen.current === state) return
    seen.current = state
    router.refresh()
  }, [state, router])
  return (
    <section className="now" aria-label="Status">
      <div role="status"><Status request={request} /></div>
      <Track request={request} steps={steps} />
      <p className="by">Requested by {request.requestedBy} on <time dateTime={request.requestedAt} suppressHydrationWarning>{when(request.requestedAt)}</time></p>
    </section>
  )
}
