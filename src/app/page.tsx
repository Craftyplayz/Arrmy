import Link from 'next/link'
import { requireAccount } from '../lib/auth/session.ts'
import { search, type SearchResult } from '../lib/requests/index.ts'
import { RequestForm } from './requests/RequestForm.tsx'
import { MEDIA_TYPES, searchType, STATUS } from './requests/view.ts'
import { SearchField } from './search/SearchField.tsx'

export const metadata = { title: 'Search · Arrmy' }

const TABS = [['all', 'All'], ['movie', 'Movies'], ['tv', 'TV']] as const

export default async function Search({ searchParams }: { searchParams: Promise<{ q?: string | string[]; type?: string | string[] }> }) {
  await requireAccount()
  const params = await searchParams
  const q = (typeof params.q === 'string' ? params.q : '').trim().slice(0, 200)
  const type = searchType(params.type)
  const results = q.length < 2 ? null : await search(q, type)
  return (
    <main>
      <h1>Search</h1>
      <form role="search" action="/">
        <label htmlFor="q">Title</label> <SearchField key={q} q={q} type={type} />
        {type !== 'all' && <input type="hidden" name="type" value={type} />}
        <button>Search</button>
      </form>
      <nav aria-label="Media Type">
        <ul className="tabs">
          {TABS.map(([value, name]) => (
            <li key={value}>
              <Link href={{ pathname: '/', query: { ...(q && { q }), ...(value !== 'all' && { type: value }) } }} aria-current={value === type ? 'page' : undefined}>
                {name}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {results && (results.length ? (
        <ul className="results">
          {results.map((r) => <Result key={`${r.mediaType}${r.tmdbId}${r.tvdbId}`} result={r} />)}
        </ul>
      ) : <p role="status">Nothing found. If you expected results, try again in a few minutes.</p>)}
    </main>
  )
}

function Result({ result: { mediaType, title, year, poster, overview, tmdbId, tvdbId, seasons, request } }: { result: SearchResult }) {
  return (
    <li data-media-type={mediaType}>
      {poster && <img className="poster" src={poster} alt={`Poster of ${title}`} width={100} loading="lazy" />}
      <h2>{title}</h2>
      <p>{[year, MEDIA_TYPES[mediaType]].filter(Boolean).join(', ')}</p>
      <p className="overview">{overview}</p>
      {request && (
        <p>
          <Link href={`/requests/${request.id}`}>{STATUS[request.status]}: see the Request for {title}</Link>
          {request.seasons && ` (seasons ${request.seasons.join(', ')} already requested)`}
        </p>
      )}
      {(!request || mediaType === 'tv') && (
        <RequestForm mediaType={mediaType} id={(mediaType === 'movie' ? tmdbId : tvdbId)!} title={title} seasons={seasons} requested={request?.seasons ?? null} />
      )}
    </li>
  )
}
