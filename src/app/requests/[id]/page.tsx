import Link from 'next/link'
import { notFound } from 'next/navigation'
import { requireAccount } from '../../../lib/auth/session.ts'
import { listProblems } from '../../../lib/problems.ts'
import { bookStates, getRequest, requestLog, titleFor } from '../../../lib/requests/index.ts'
import { booksOf, requestRow } from '../../../lib/requests/store.ts'
import { Cases } from '../../admin/Problems.tsx'
import { TitleHead } from '../../TitleHead.tsx'
import { CopyLog } from '../CopyLog.tsx'
import { LiveStatus } from '../live.tsx'
import { Manage } from '../Manage.tsx'
import { ManualBox } from '../ManualBox.tsx'
import { RequestForm } from '../RequestForm.tsx'
import { FullLog } from '../Steps.tsx'
import { duration, logText, positiveId, requestFor, seasonChoices } from '../view.ts'

export const metadata = { title: 'Request · Arrmy' }

export default async function RequestPage({ params }: { params: Promise<{ id: string }> }) {
  const account = await requireAccount()
  const id = positiveId((await params).id)
  const request = id === null ? null : getRequest(id)
  if (!request) notFound()
  const admin = account.role === 'admin'
  const steps = requestLog(request.id, account)
  const { external_id: externalId, scope } = requestRow(request.id)!
  // the backdrop, facts and seasons come from the app; without it the page shows what the Request itself holds
  const podcast = request.mediaType === 'podcast'
  const found = scope !== 'title' || podcast ? undefined : await titleFor(request.mediaType, externalId).catch((error) => {
    console.error(`[pages] ${(error as Error).message}`)
    return undefined
  })
  const title = found ?? { ...request, overview: '', backdrop: null, rating: null, runtime: null, genres: [], trailer: null }
  const books = scope === 'title' ? [] : bookStates(request.id)
  const problems = admin ? listProblems(true).filter((p) => p.requestId === request.id) : []
  return (
    <main id="content" tabIndex={-1} className={title.backdrop ? 'over title' : 'plain'}>
      <TitleHead title={{ ...title, title: request.title, narrator: request.narrator, year: request.year, poster: request.poster ?? title.poster }}>
        <LiveStatus initial={requestFor(admin)(request)} steps={steps.map(({ kind, startedAt }) => ({ kind, startedAt }))} />
      </TitleHead>

      {request.mediaType === 'tv' && (found
        ? seasonChoices(found.seasons!, request.seasons).open.length > 0
          && <RequestForm mediaType="tv" id={externalId} title={request.title} seasons={found.seasons} requested={request.seasons} />
        : <p className="note">The seasons cannot be listed right now. Try again in a few minutes.</p>)}

      {request.mediaType === 'audiobook' && scope === 'title' && (
        <p className="block"><Link className="btn" href={`/title/audiobook/${externalId}?narrators=choose`}>Request another narrator</Link></p>
      )}

      {podcast && <p className="note">New episodes arrive by themselves.</p>}

      {scope !== 'title' && (
        <section className="block" aria-labelledby="books">
          <h2 id="books">Books</h2>
          <div className="scroll" tabIndex={0} role="region" aria-label="Books of this Request">
            <table>
              <thead><tr><th scope="col">Book</th><th scope="col">Author</th><th scope="col">Status</th></tr></thead>
              <tbody>
                {books.map((b, i) => (
                  <tr key={i}><td className="wrap">{b.position !== null && `${b.position}. `}{b.title}{b.year ? ` (${b.year})` : ''}{b.narrator && `, read by ${b.narrator}`}</td><td>{b.author}</td><td>{b.state}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          <p><Link className="btn" href={`/title/${request.mediaType}/${externalId}?scope=${scope}`}>Add books</Link></p>
        </section>
      )}

      {admin && (
        <section className="zone" aria-labelledby="adm">
          <div className="zone-h"><h2 id="adm">Admin</h2><p>Only the Admin sees this</p></div>
          <div className="zone-in">
            <div>
              <section>
                <h3>Problems</h3>
                {problems.length ? <Cases problems={problems} /> : <p className="muted">No Problems with this Request.</p>}
                {request.status !== 'available' && !podcast && (
                  <ManualBox id={request.id} mediaType={request.mediaType}
                    books={scope === 'title' ? undefined : booksOf(request.id).filter((b) => b.available_at === null).map(({ id, title }) => ({ id, title }))} />
                )}
              </section>
              <section style={{ marginTop: 24 }}>
                <h3>Manage</h3>
                <Manage id={request.id} title={request.title} mediaType={request.mediaType} />
              </section>
            </div>
            <section>
              <h3>Request Log</h3>
              {request.availableAt && (
                <p className="muted">From Request to playable: {duration(Date.parse(request.availableAt) - Date.parse(request.requestedAt))}</p>
              )}
              <CopyLog text={logText(request, steps)} />
              <FullLog steps={steps} />
            </section>
          </div>
        </section>
      )}
    </main>
  )
}
