import { notFound } from 'next/navigation'
import { requireAccount } from '../../../lib/auth/session.ts'
import { listProblems } from '../../../lib/problems.ts'
import { getRequest, requestLog, type RequestRow } from '../../../lib/requests/index.ts'
import { lookupOne } from '../../../lib/requests/media.ts'
import { requestRow } from '../../../lib/requests/store.ts'
import { Problems } from '../../admin/Problems.tsx'
import { CopyLog } from '../CopyLog.tsx'
import { LiveStatus } from '../live.tsx'
import { Manage } from '../Manage.tsx'
import { RequestForm } from '../RequestForm.tsx'
import { FullLog, Steps } from '../Steps.tsx'
import { duration, logText, MEDIA_TYPES, positiveId, safeRequest, seasonChoices, when } from '../view.ts'

export const metadata = { title: 'Request · Arrmy' }

export default async function RequestPage({ params }: { params: Promise<{ id: string }> }) {
  const account = await requireAccount()
  const id = positiveId((await params).id)
  const request = id === null ? null : getRequest(id)
  if (!request) notFound()
  const admin = account.role === 'admin'
  const steps = requestLog(request.id, account)
  return (
    <main>
      <h1>{request.title}{request.year ? ` (${request.year})` : ''}</h1>
      {request.poster && <img className="poster" src={request.poster} alt={`Poster of ${request.title}`} width={200} />}
      <p>
        {MEDIA_TYPES[request.mediaType]}{request.seasons && `, seasons ${request.seasons.join(', ')}`}.
        {' '}Requested by {request.requestedBy} on <time dateTime={request.requestedAt}>{when(request.requestedAt)}</time>.
      </p>
      <LiveStatus initial={safeRequest(request)} />
      {request.mediaType === 'tv' && <AddSeasons request={request} />}

      <section aria-labelledby="log">
        <h2 id="log">{admin ? 'Request Log' : 'Steps'}</h2>
        {admin ? (
          <>
            {request.availableAt && (
              <p className="total">From Request to playable: {duration(Date.parse(request.availableAt) - Date.parse(request.requestedAt))}</p>
            )}
            <CopyLog text={logText(request, steps)} />
            <FullLog steps={steps} />
          </>
        ) : <Steps steps={steps} />}
      </section>

      {admin && (
        <>
          <section aria-labelledby="problems">
            <h2 id="problems">Problems</h2>
            <Problems problems={listProblems(true).filter((p) => p.requestId === request.id)} />
          </section>
          <section aria-labelledby="manage">
            <h2 id="manage">Manage</h2>
            <Manage id={request.id} title={request.title} />
          </section>
        </>
      )}
    </main>
  )
}

/** Anyone can add the seasons nobody has asked for yet. Only Sonarr knows which a show has. */
async function AddSeasons({ request }: { request: RequestRow }) {
  const tvdbId = requestRow(request.id)!.external_id
  const show = await lookupOne('tv', tvdbId).catch((error) => {
    console.error(`[pages] ${(error as Error).message}`)
    return undefined
  })
  if (show && !seasonChoices(show.seasons!, request.seasons).open.length) return null
  return (
    <section aria-labelledby="seasons">
      <h2 id="seasons">Add seasons</h2>
      {show
        ? <RequestForm mediaType="tv" id={tvdbId} title={request.title} seasons={show.seasons} requested={request.seasons} />
        : <p>The seasons cannot be listed right now. Try again in a few minutes.</p>}
    </section>
  )
}
