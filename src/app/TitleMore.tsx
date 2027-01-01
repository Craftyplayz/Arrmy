import Link from 'next/link'
import { Suspense } from 'react'
import { shown } from '../lib/img.ts'
import { details, hasKey, type Kind, type Person, tagged } from '../lib/tmdb.ts'
import { logged, Shelf } from './discover/Cards.tsx'
import { Collection } from './requests/Collection.tsx'

/** To the person's page, when TMDB says who it is. */
const Who = ({ person: p, children }: { person: Person; children: React.ReactNode }) =>
  (p.id ? <Link href={`/person/${p.id}`}>{children}</Link> : <>{children}</>)

async function More({ type, id }: { type: Kind; id: number }) {
  // cached, so a page that asked for the same asks TMDB once
  const more = await details(type, id).catch(logged)
  if (!more) return null
  return (
    <>
      <div className="more">
        <div>
          {more.crew.length > 0 && (
            <section className="block">
              <h2>Crew</h2>
              <ul className="crew">
                {more.crew.map((p, i) => <li key={i}><Who person={p}><b>{p.role}</b>{p.name}</Who></li>)}
              </ul>
            </section>
          )}
          {more.cast.length > 0 && (
            <section className="block">
              <h2>Cast</h2>
              <ul className="cast">
                {more.cast.map((p, i) => (
                  <li key={i}>
                    <Who person={p}>
                      {/* a plain round tile when TMDB has no photo */}
                      <img src={shown(p.photo, 'face') ?? 'data:image/gif;base64,R0lGODlhAQABAAAAACw='} alt="" loading="lazy" style={{ background: 'var(--raise)' }} />
                      <b>{p.name}</b>{p.role}
                    </Who>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
        {more.facts.length > 0 && (
          <aside className="side" aria-label="Facts">
            <dl>{more.facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
          </aside>
        )}
      </div>
      {type === 'movie' && <Collection movie={id} />}
      <Shelf name="Similar titles" items={tagged(more.similar)} />
    </>
  )
}

/** What TMDB adds under a movie or show, the same whether it has been requested or not: crew, cast, facts, the collection and similar titles. Nothing without a TMDB key. */
export const TitleMore = (props: { type: Kind; id: number }) => hasKey() && <Suspense><More {...props} /></Suspense>
