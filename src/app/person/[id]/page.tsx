import { notFound } from 'next/navigation'
import { requireAccount } from '../../../lib/auth/session.ts'
import { shown } from '../../../lib/img.ts'
import { credits, hasKey, type Item, tagged } from '../../../lib/tmdb.ts'
import { Cards, logged, NoKey, NotNow } from '../../discover/Cards.tsx'
import { positiveId } from '../../requests/view.ts'

export const metadata = { title: 'Person · Arrmy' }

const Titles = ({ name, items, eager }: { name: string; items: Item[]; eager?: number }) =>
  items.length > 0 && <section className="shelf"><h2>{name}</h2><ul className="grid"><Cards items={tagged(items)} eager={eager} /></ul></section>

/** Someone of a cast or crew: the movies and shows they were part of, each to its title page or Request. */
export default async function PersonPage({ params }: { params: Promise<{ id: string }> }) {
  const account = await requireAccount()
  const id = positiveId((await params).id)
  if (id === null) notFound()
  const found = hasKey() ? await credits(id).catch(logged) : null
  if (found === undefined) notFound()
  return (
    <main id="content" tabIndex={-1}>
      <div className="person">
        {found?.photo && <img src={shown(found.photo, 'face')!} alt="" />}
        <h1 className="page-h">{found?.name ?? 'Person'}</h1>
      </div>
      {!hasKey() ? <NoKey admin={account.role === 'admin'} /> : !found ? <NotNow /> : (
        <>
          {found.about && <p className="note plot">{found.about}</p>}
          {/* what they are known for comes first */}
          {found.known === 'Acting' && <Titles name="Acted in" items={found.acted} eager={6} />}
          <Titles name="Worked on" items={found.made} eager={found.known === 'Acting' ? 0 : 6} />
          {found.known !== 'Acting' && <Titles name="Acted in" items={found.acted} />}
          {!found.acted.length && !found.made.length && <p className="note">No movies or shows are listed for {found.name}.</p>}
        </>
      )}
    </main>
  )
}
