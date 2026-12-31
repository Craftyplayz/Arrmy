import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { requireAccount } from '../../../../lib/auth/session.ts'
import { groupFor, titleFor } from '../../../../lib/requests/index.ts'
import type { BookMedia, Scope } from '../../../../lib/requests/rules.ts'
import { BookForm, RequestForm } from '../../../requests/RequestForm.tsx'
import { isBookType, MEDIA_TYPES, positiveId, scopeOf, searchType } from '../../../requests/view.ts'
import { TitleHead } from '../../../TitleHead.tsx'

export const metadata = { title: 'Title · Arrmy' }

const NotNow = () => <main id="content" tabIndex={-1}><h1 className="page-h">Title</h1><p className="note">This title cannot be shown right now. Try again in a few minutes.</p></main>

/** A series or everything by an author. Unlike a title, it stays after it is requested: more books can be added. */
async function GroupPage({ type, scope, id }: { type: BookMedia; scope: Scope; id: number }) {
  const group = await groupFor(type, scope, id).catch((error) => {
    console.error(`[pages] ${(error as Error).message}`)
    return null
  })
  if (group === null) return <NotNow />
  if (!group) notFound()
  return (
    <main id="content" tabIndex={-1} className="plain">
      <h1 className="page-h">{group.title}</h1>
      <p className="note">{MEDIA_TYPES[type]}s. {group.requestId && <Link href={`/requests/${group.requestId}`}>See the Request</Link>}</p>
      <BookForm mediaType={type} scope={scope} id={id} group={group} />
      {group.unmatched.length > 0 && <p className="note">Not found on OpenLibrary, so they cannot be requested: {group.unmatched.join(', ')}</p>}
    </main>
  )
}

/** A title nobody has requested yet. Once it is, its Request page takes over. */
export default async function TitlePage({ params, searchParams }: {
  params: Promise<{ type: string; id: string }>; searchParams: Promise<{ scope?: string | string[] }>
}) {
  await requireAccount()
  const { type: rawType, id: rawId } = await params
  const type = searchType(rawType), id = positiveId(rawId), scope = scopeOf((await searchParams).scope)
  if (type === 'all' || id === null) notFound()
  if (isBookType(type) && scope !== 'title') return <GroupPage type={type} scope={scope} id={id} />
  const title = await titleFor(type, id).catch((error) => {
    console.error(`[pages] ${(error as Error).message}`)
    return null
  })
  if (title === null) return <NotNow />
  if (!title) notFound()
  if (title.request) redirect(`/requests/${title.request.id}`)
  return (
    <main id="content" tabIndex={-1} className={title.backdrop ? 'over title' : 'plain'}>
      <TitleHead title={title} />
      <RequestForm mediaType={type} id={id} title={title.title} seasons={title.seasons} requested={null} />
    </main>
  )
}
