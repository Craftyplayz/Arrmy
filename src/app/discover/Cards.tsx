import Link from 'next/link'
import type { Tagged } from '../../lib/tmdb.ts'
import { Poster } from '../Poster.tsx'
import { MEDIA_TYPES, STATUS } from '../requests/view.ts'

/** Cards like the search results': to the Request when there is one, to the title's own page when not. */
export const Cards = ({ items, eager = 0 }: { items: Tagged[]; eager?: number }) =>
  items.map(({ mediaType, id, title, year, poster, request }, i) => (
    <li key={`${mediaType}${id}`}>
      <Link className="t" href={request ? `/requests/${request.id}` : `/title/${mediaType}/${id}`}>
        <Poster src={poster} title={title} eager={i < eager}>
          {request && <span className={`tag ${request.status}`}>{STATUS[request.status]}{request.percent !== null && ` ${request.percent}%`}</span>}
        </Poster>
        <span className="words"><b>{title}</b>{[year, MEDIA_TYPES[mediaType]].filter(Boolean).join(', ')}</span>
      </Link>
    </li>
  ))

export const Shelf = ({ name, items, eager }: { name: string; items: Tagged[]; eager?: number }) =>
  items.length > 0 && (
    <section className="shelf">
      <h2>{name}</h2>
      <ul className="strip"><Cards items={items} eager={eager} /></ul>
    </section>
  )

export const NoKey = ({ admin }: { admin: boolean }) =>
  <p className="note">{admin ? 'Discover needs a TMDB key: TMDB_API_KEY' : 'Discover is not set up yet.'}</p>

export const NotNow = () => <p className="note">Discover cannot be shown right now. Try again in a few minutes.</p>

export const logged = (error: unknown) => {
  console.error(`[pages] ${(error as Error).message}`)
  return null
}
