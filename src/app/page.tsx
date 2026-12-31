import Link from 'next/link'
import { requireAccount } from '../lib/auth/session.ts'
import { findGroups, search, type SearchResult } from '../lib/requests/index.ts'
import { Poster } from './Poster.tsx'
import { isBookType, MEDIA_TYPES, searchType, STATUS, titleId } from './requests/view.ts'
import { SearchField } from './search/SearchField.tsx'

export const metadata = { title: 'Search · Arrmy' }

const TABS = [['all', 'All'], ['movie', 'Movies'], ['tv', 'TV'], ['audiobook', 'Audiobooks'], ['ebook', 'Ebooks'], ['podcast', 'Podcasts'], ['music', 'Music'], ['manga', 'Manga']] as const

export default async function Search({ searchParams }: { searchParams: Promise<{ q?: string | string[]; type?: string | string[] }> }) {
  const account = await requireAccount()
  const params = await searchParams
  const q = (typeof params.q === 'string' ? params.q : '').trim().slice(0, 200)
  const type = searchType(params.type)
  const [results, groups] = q.length < 2 ? [null, null] : await Promise.all([search(q, type), isBookType(type) ? findGroups(q) : null])
  // a whole author as audiobooks is the Admin's alone; anyone may ask for one as ebooks
  const wholeAuthor = type !== 'audiobook' || account.role === 'admin'
  return (
    <main id="content" tabIndex={-1}>
      <h1 className="sr">Search</h1>
      <div className="tight">
        <form className="find" role="search" action="/">
          <label className="sr" htmlFor="q">Search for a title</label>
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></svg>
          <SearchField key={q} q={q} type={type} />
          {type !== 'all' && <input type="hidden" name="type" value={type} />}
          <button className="sr">Search</button>
        </form>
        <nav className="chips" aria-label="Media Type">
          {TABS.map(([value, name]) => (
            <Link key={value} href={{ pathname: '/', query: { ...(q && { q }), ...(value !== 'all' && { type: value }) } }} aria-current={value === type ? 'page' : undefined}>
              {name}
            </Link>
          ))}
        </nav>
      </div>
      {groups && (wholeAuthor ? groups.authors.length : 0) + groups.series.length > 0 && (
        <nav className="chips" aria-label="Whole series and authors">
          {groups.series.map((s) => (
            <Link key={`s${s.id}`} href={`/title/${type}/${s.id}?scope=series`}>{s.name}, series{s.author && ` by ${s.author}`}</Link>
          ))}
          {wholeAuthor && groups.authors.map((a) => <Link key={`a${a.id}`} href={`/title/${type}/${a.id}?scope=author`}>Everything by {a.name}</Link>)}
        </nav>
      )}
      {results && (results.length ? (
        <>
          <p className="said" role="status">{results.length} {results.length === 1 ? 'title' : 'titles'} for {q}</p>
          <ul className={type === 'podcast' ? 'grid real' : 'grid'}>
            {results.map((r, i) => <Result key={`${r.mediaType}${r.albumMbid ?? titleId(r)}`} result={r} q={q} eager={i < 6} />)}
          </ul>
        </>
      ) : <p className="said" role="status">Nothing found. If you expected results, try again in a few minutes.</p>)}
    </main>
  )
}

/** Every card opens a page: the Request when there is one, the title's own page when not. */
function Result({ result, q, eager }: { result: SearchResult; q: string; eager: boolean }) {
  const { mediaType, title, author, year, poster, request, owned } = result
  // an album leads to its artist's page with itself ticked
  const query = mediaType === 'podcast' || mediaType === 'manga' ? `?${new URLSearchParams({ q })}` : result.albumMbid ? `?album=${result.albumMbid}` : ''
  return (
    <li>
      <Link className="t" href={request ? `/requests/${request.id}` : `/title/${mediaType}/${titleId(result)}${query}`}>
        <Poster src={poster} title={title} eager={eager}>
          {request && <span className={`tag ${request.status}`}>{STATUS[request.status]}{request.percent !== null && ` ${request.percent}%`}</span>}
          {!request && owned && <span className="tag available">{STATUS.available}</span>}
        </Poster>
        <span className="words"><b>{title}</b>{[author, year, MEDIA_TYPES[mediaType]].filter(Boolean).join(', ')}</span>
      </Link>
    </li>
  )
}
