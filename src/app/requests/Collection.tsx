import { Suspense } from 'react'
import { collection, details, hasKey, tagged } from '../../lib/tmdb.ts'
import { Cards, logged } from '../discover/Cards.tsx'
import { ActionForm } from '../sign-in/ActionForm.tsx'
import { requestCollectionAction } from './collection-actions.ts'

async function Films({ movie }: { movie: number }) {
  // cached, so the title page, which asks for the same, asks TMDB once
  const id = (await details('movie', movie).catch(logged))?.collection
  const found = id ? await collection(id).catch(logged) : null
  if (!found?.films.length) return null
  const films = tagged(found.films), left = films.filter((f) => !f.request).length
  return (
    <section className="shelf">
      <h2>Part of {found.name}</h2>
      <ul className="strip"><Cards items={films} /></ul>
      {/* the form stays when nothing is left, or its answer would go with it */}
      <div style={{ padding: '0 var(--edge)' }}>
        <ActionForm action={requestCollectionAction} submit={`Request all ${left}`} button={left ? 'btn' : 'gone'}>
          <input type="hidden" name="collection" value={id!} />
        </ActionForm>
      </div>
    </section>
  )
}

/** A movie's franchise. It comes after the rest of the page, and not at all for a film in none or without a TMDB key. */
export const Collection = ({ movie }: { movie: number }) => hasKey() && <Suspense><Films movie={movie} /></Suspense>
