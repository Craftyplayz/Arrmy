import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Suspense } from 'react'
import { requireAccount } from '../../../lib/auth/session.ts'
import { problemsOf } from '../../../lib/problems.ts'
import { albumStates, artistFor, bookStates, getRequest, requestLog, stepTimes, titleFor } from '../../../lib/requests/index.ts'
import type { LogStep } from '../../../lib/requests/rules.ts'
import { comicOf } from '../../../lib/requests/comics.ts'
import { watchedBy } from '../../../lib/requests/history.ts'
import { mangaOf } from '../../../lib/requests/manga.ts'
import { booksOf, requestRow } from '../../../lib/requests/store.ts'
import { Cases } from '../../admin/Problems.tsx'
import { TitleHead } from '../../TitleHead.tsx'
import { TitleMore } from '../../TitleMore.tsx'
import { CopyLog } from '../CopyLog.tsx'
import { LiveStatus } from '../live.tsx'
import { Manage } from '../Manage.tsx'
import { StopFollowing } from '../StopFollowing.tsx'
import { ManualBox } from '../ManualBox.tsx'
import { OpenIn } from '../OpenIn.tsx'
import { Report } from '../Report.tsx'
import { Subtitles } from '../Subtitles.tsx'
import { AlbumForm, RequestForm } from '../RequestForm.tsx'
import { FullLog } from '../Steps.tsx'
import { duration, logText, mbidOf, positiveId, requestFor, seasonChoices, watcherLine } from '../view.ts'

export const metadata = { title: 'Request · Arrmy' }

export default async function RequestPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ album?: string | string[] }> }) {
  const account = await requireAccount()
  const id = positiveId((await params).id)
  const request = id === null ? null : getRequest(id)
  if (!request) notFound()
  const admin = account.role === 'admin'
  // the whole log, with every release of every search, is the Admin's: a Requester's page draws only the four stages
  const steps = admin ? requestLog(request.id, account) : stepTimes(request.id)
  const row = requestRow(request.id)!, { external_id: externalId, scope, mbid } = row
  // the backdrop, facts and seasons come from the app; without it the page shows what the Request itself holds
  const podcast = request.mediaType === 'podcast'
  const music = request.mediaType === 'music'
  const manga = request.mediaType === 'manga' ? mangaOf(row) : null
  const comic = request.mediaType === 'comic' ? comicOf(row) : null
  const artist = !music ? undefined : await artistFor(mbid).catch((error) => {
    console.error(`[pages] ${(error as Error).message}`)
    return undefined
  })
  const found = music ? artist?.title : scope !== 'title' || podcast || manga || comic ? undefined : await titleFor(request.mediaType, externalId).catch((error) => {
    console.error(`[pages] ${(error as Error).message}`)
    return undefined
  })
  const title = found ?? { ...request, overview: '', backdrop: null, rating: null, runtime: null, genres: [], trailer: null, ...(manga && { overview: manga.overview, genres: manga.genres, about: manga.about }), ...(comic && { overview: comic.overview, about: comic.about }) }
  const books = scope === 'title' ? [] : bookStates(request.id)
  const problems = admin ? problemsOf(request.id) : []
  const watchers = watchedBy(request.id, account) // none for a Requester
  return (
    <main id="content" tabIndex={-1} className={title.backdrop ? 'over title' : 'plain'}>
      <TitleHead title={{ ...title, title: request.title, narrator: request.narrator, year: request.year, poster: request.poster ?? title.poster }}>
        <LiveStatus initial={requestFor(admin)(request)} steps={steps.map(({ kind, startedAt }) => ({ kind, startedAt }))} />
      </TitleHead>

      {/* asks Plex who it is, which takes 3 s when Plex is down: the page does not wait for that */}
      <Suspense><OpenIn id={request.id} /></Suspense>
      {request.follows && <p className="note">New seasons are added by themselves, once their first episode has aired.</p>}
      {request.status === 'available' && (request.mediaType === 'movie' || request.mediaType === 'tv') && <Report id={request.id} tv={request.mediaType === 'tv'} />}
      {request.mediaType === 'tv' && (found
        ? seasonChoices(found.seasons!, request.seasons).open.length > 0
          && <RequestForm mediaType="tv" id={externalId} title={request.title} seasons={found.seasons} requested={request.seasons} follows={request.follows} />
        : <p className="note">The seasons cannot be listed right now. Try again in a few minutes.</p>)}

      {music && (
        <section className="block" aria-labelledby="albums">
          <h2 id="albums">Albums</h2>
          <div className="scroll" tabIndex={0} role="region" aria-label="Albums of this Request">
            <table>
              <thead><tr><th scope="col">Album</th><th scope="col">Status</th></tr></thead>
              <tbody>
                {albumStates(request.id).map((a) => <tr key={a.mbid}><td className="wrap">{a.title}{a.year ? ` (${a.year})` : ''}</td><td>{a.state}</td></tr>)}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {music && (artist
        ? <AlbumForm id={mbid} name={request.title} albums={artist.albums.filter((a) => !a.requested)} requested asked={mbidOf((await searchParams).album)} />
        : <p className="note">The albums cannot be listed right now. Try again in a few minutes.</p>)}

      {request.mediaType === 'audiobook' && scope === 'title' && (
        <p className="block"><Link className="btn" href={`/title/audiobook/${externalId}?narrators=choose`}>Request another narrator</Link></p>
      )}

      {podcast && <p className="note">New episodes arrive by themselves.</p>}
      {manga && <p className="note">New chapters arrive by themselves.</p>}
      {comic && <p className="note">New issues arrive by themselves.</p>}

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

      {(request.mediaType === 'movie' || request.mediaType === 'tv') && <Subtitles id={request.id} />}
      {(request.mediaType === 'movie' || request.mediaType === 'tv') && <TitleMore type={request.mediaType} id={externalId} />}

      {admin && (
        // folded away, so the Admin sees the page as a Requester does until asking for more
        <details className="admin-view">
        <summary>Admin view</summary>
        <section className="zone" aria-labelledby="adm">
          <div className="zone-h"><h2 id="adm">Admin</h2><p>Only the Admin sees this</p></div>
          <div className="zone-in">
            <div>
              <section>
                <h3>Problems</h3>
                {problems.length ? <Cases problems={problems} /> : <p className="muted">No Problems with this Request.</p>}
                {request.status !== 'available' && !podcast && !music && !manga && !comic && (
                  <ManualBox id={request.id} mediaType={request.mediaType}
                    books={scope === 'title' ? undefined : booksOf(request.id).filter((b) => b.available_at === null).map(({ id, title }) => ({ id, title }))} />
                )}
              </section>
              {watchers.length > 0 && (
                <section style={{ marginTop: 24 }}>
                  <h3>Watched by</h3>
                  <ul className="lines">{watchers.map((w) => <li key={w.who}>{watcherLine(w, request.mediaType)}</li>)}</ul>
                </section>
              )}
              <section style={{ marginTop: 24 }}>
                <h3>Manage</h3>
                <Manage id={request.id} title={request.title} mediaType={request.mediaType} />
                {request.follows && <StopFollowing id={request.id} />}
              </section>
            </div>
            <section>
              <h3>Request Log</h3>
              {request.availableAt && (
                <p className="muted">From Request to playable: {duration(Date.parse(request.availableAt) - Date.parse(request.requestedAt))}</p>
              )}
              <CopyLog text={logText(request, steps as LogStep[])} />
              <FullLog steps={steps as LogStep[]} />
            </section>
          </div>
        </section>
        </details>
      )}
    </main>
  )
}
