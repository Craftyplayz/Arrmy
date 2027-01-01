import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { Suspense } from 'react'
import { requireAccount } from '../../../../lib/auth/session.ts'
import { shown } from '../../../../lib/img.ts'
import { artistFor, groupFor, narratorsFor, titleFor } from '../../../../lib/requests/index.ts'
import type { BookMedia, Scope } from '../../../../lib/requests/rules.ts'
import { details, hasKey, tagged } from '../../../../lib/tmdb.ts'
import { logged, Shelf } from '../../../discover/Cards.tsx'
import { Collection } from '../../../requests/Collection.tsx'
import { AlbumForm, BookForm, NarratorForm, RequestForm } from '../../../requests/RequestForm.tsx'
import { isBookType, MEDIA_TYPES, mbidOf, positiveId, scopeOf, searchType } from '../../../requests/view.ts'
import { TitleHead } from '../../../TitleHead.tsx'

export const metadata = { title: 'Title · Arrmy' }

const NotNow = () => <main id="content" tabIndex={-1}><h1 className="page-h">Title</h1><p className="note">This title cannot be shown right now. Try again in a few minutes.</p></main>

const Looking = ({ title }: { title: string }) => <p className="note" role="status">Looking for the narrators of {title}. This can take a minute.</p>
const STILL = 'Some narrators could not be looked up yet. Load the page again in a few minutes to see them.'

/** Looks up who reads the book, which takes a while, so it comes after the rest of the page. */
async function Narrators({ id, title }: { id: number; title: string }) {
  const { names, missing } = await narratorsFor('title', id), found = names[id] ?? []
  return (
    <>
      {!found.length && <p className="note">{missing ? STILL : `Nothing was found that says who reads ${title}, so only any narrator can be requested.`}</p>}
      <NarratorForm id={id} title={title} narrators={found} />
    </>
  )
}

async function NarratorsOfBooks({ id, group }: { id: number; group: NonNullable<Awaited<ReturnType<typeof groupFor>>> }) {
  const { names, missing } = await narratorsFor('series', id)
  return <>{missing && <p className="note">{STILL}</p>}<BookForm mediaType="audiobook" scope="series" id={id} group={group} narrators={names} /></>
}

/** A series or everything by an author. Unlike a title, it stays after it is requested: more books can be added. */
async function GroupPage({ type, scope, id, choosing }: { type: BookMedia; scope: Scope; id: number; choosing: boolean }) {
  const group = await groupFor(type, scope, id).catch((error) => {
    console.error(`[pages] ${(error as Error).message}`)
    return null
  })
  if (group === null) return <NotNow />
  if (!group) notFound()
  const narrators = type === 'audiobook' && scope === 'series' && group.books.length > group.requested.length
  return (
    <main id="content" tabIndex={-1} className="plain">
      <h1 className="page-h">{group.title}</h1>
      <p className="note">{MEDIA_TYPES[type]}s. {group.requestId && <Link href={`/requests/${group.requestId}`}>See the Request</Link>}</p>
      {narrators && !choosing && <p className="note"><Link className="btn" href={`/title/audiobook/${id}?scope=series&narrators=choose`}>Choose narrators</Link></p>}
      {narrators && choosing
        ? <Suspense fallback={<Looking title={group.title} />}><NarratorsOfBooks id={id} group={group} /></Suspense>
        : <BookForm mediaType={type} scope={scope} id={id} group={group} />}
      {group.unmatched.length > 0 && <p className="note">Not found on OpenLibrary, so they cannot be requested: {group.unmatched.join(', ')}</p>}
    </main>
  )
}

/** An artist nobody has requested yet. Once it is, its Request page takes over, the album searched for still ticked. */
async function ArtistPage({ mbid, album }: { mbid: string; album: string | null }) {
  const found = await artistFor(mbid).catch((error) => {
    console.error(`[pages] ${(error as Error).message}`)
    return null
  })
  if (found === null) return <NotNow />
  if (!found) notFound()
  if (found.requestId) redirect(`/requests/${found.requestId}${album ? `?album=${album}` : ''}`)
  return (
    <main id="content" tabIndex={-1} className="plain">
      <TitleHead title={found.title} />
      <AlbumForm id={mbid} name={found.title.title} albums={found.albums} requested={false} asked={album} />
    </main>
  )
}

/** A title nobody has requested yet. Once it is, its Request page takes over. */
export default async function TitlePage({ params, searchParams }: {
  params: Promise<{ type: string; id: string }>; searchParams: Promise<{ scope?: string | string[]; narrators?: string | string[]; q?: string | string[]; album?: string | string[] }>
}) {
  await requireAccount()
  const { type: rawType, id: rawId } = await params, asked = await searchParams
  const type = searchType(rawType), id = positiveId(rawId), scope = scopeOf(asked.scope), choosing = type === 'audiobook' && asked.narrators === 'choose'
  if (type === 'music') {
    const mbid = mbidOf(rawId)
    if (!mbid) notFound()
    return <ArtistPage mbid={mbid} album={mbidOf(asked.album)} />
  }
  if (type === 'all' || id === null) notFound()
  if (isBookType(type) && scope !== 'title') return <GroupPage type={type} scope={scope} id={id} choosing={choosing} />
  const term = (type === 'podcast' || type === 'manga') && typeof asked.q === 'string' ? asked.q.slice(0, 200) : undefined
  const [title, more] = await Promise.all([
    titleFor(type, id, term).catch(logged),
    // without it the page shows what Radarr or Sonarr say
    (type === 'movie' || type === 'tv') && hasKey() ? details(type, id).catch(logged) : null,
  ])
  if (title === null) return <NotNow />
  if (!title) notFound()
  // another Edition of a requested book is a Request of its own
  if (title.request && !choosing) redirect(`/requests/${title.request.id}`)
  return (
    <main id="content" tabIndex={-1} className={title.backdrop ? 'over title' : 'plain'}>
      <TitleHead title={more ? { ...title, trailer: title.trailer ?? more.trailer } : title} />
      {choosing ? <Suspense fallback={<Looking title={title.title} />}><Narrators id={id} title={title.title} /></Suspense> : (
        <>
          {title.owned
            ? <p className="note">Available. {type === 'comic' ? 'The library already has this comic.' : type === 'manga' ? 'The library already has this manga.' : 'Audiobookshelf already has this podcast.'}</p>
            : <RequestForm mediaType={type} id={id} title={title.title} seasons={title.seasons} requested={null} term={term} />}
          {type === 'audiobook' && <p className="note"><Link className="btn" href={`/title/audiobook/${id}?narrators=choose`}>Choose a narrator</Link></p>}
        </>
      )}
      {type === 'movie' && <Collection movie={id} />}
      {more && more.cast.length > 0 && (
        <section className="block">
          <h2>Cast</h2>
          <ul className="cast">
            {more.cast.map((p, i) => (
              <li key={i}>
                {/* a plain round tile when TMDB has no photo */}
                <img src={shown(p.photo, 'face') ?? 'data:image/gif;base64,R0lGODlhAQABAAAAACw='} alt="" loading="lazy" style={{ background: 'var(--raise)' }} />
                <b>{p.name}</b>{p.role}
              </li>
            ))}
          </ul>
        </section>
      )}
      {more && <Shelf name="Similar titles" items={tagged(more.similar)} />}
    </main>
  )
}
