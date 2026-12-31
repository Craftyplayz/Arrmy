import Link from 'next/link'
import { notFound } from 'next/navigation'
import { requireAccount } from '../../../../lib/auth/session.ts'
import { byGenre, hasKey, tagged } from '../../../../lib/tmdb.ts'
import { positiveId } from '../../../requests/view.ts'
import { Cards, logged, NoKey, NotNow } from '../../Cards.tsx'

export const metadata = { title: 'Discover · Arrmy' }

export default async function Genre({ params, searchParams }: {
  params: Promise<{ type: string; genre: string }>; searchParams: Promise<{ page?: string | string[] }>
}) {
  const account = await requireAccount()
  const { type, genre: raw } = await params, genre = positiveId(raw)
  if ((type !== 'movie' && type !== 'tv') || genre === null) notFound()
  const found = hasKey() ? await byGenre(type, genre, positiveId((await searchParams).page) ?? 1).catch(logged) : undefined
  if (hasKey() && found === undefined) notFound()
  return (
    <main id="content" tabIndex={-1}>
      <h1 className="page-h">{found ? `${found.name} ${type === 'movie' ? 'movies' : 'shows'}` : 'Discover'}</h1>
      {!hasKey() ? <NoKey admin={account.role === 'admin'} /> : !found ? <NotNow /> : (
        <>
          {found.page > 1 && <p className="said">Page {found.page}</p>}
          <ul className="grid"><Cards items={tagged(found.items)} eager={6} /></ul>
          {found.more && <p className="note"><Link className="btn" href={`/discover/${type}/${genre}?page=${found.page + 1}`}>More</Link></p>}
        </>
      )}
    </main>
  )
}
