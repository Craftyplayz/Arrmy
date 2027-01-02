import Form from 'next/form'
import Link from 'next/link'
import { Suspense } from 'react'
import { requireAccount } from '../lib/auth/session.ts'
import { shown } from '../lib/img.ts'
import type { Account } from '../lib/accounts.ts'
import { findGroups, listRequests, search, type SearchResult } from '../lib/requests/index.ts'
import { genreTiles, hasKey, type Kind, popular, STUDIOS, tagged, trending, upcoming } from '../lib/tmdb.ts'
import { logged, Shelf, Tiles } from './discover/Cards.tsx'
import { Row } from './discover/Row.tsx'
import { Poster } from './Poster.tsx'
import { isBookType, MEDIA_TYPES, requestFor, searchType, STATUS, titleId, titleLine } from './requests/view.ts'
import { SearchField } from './search/SearchField.tsx'

export const metadata = { title: 'Search · Arrmy' }

const TABS = [['all', 'Movies & TV'], ['movie', 'Movies'], ['tv', 'TV'], ['audiobook', 'Audiobooks'], ['ebook', 'Ebooks'], ['podcast', 'Podcasts'], ['music', 'Music'], ['manga', 'Manga'], ['comic', 'Comics']] as const

export default async function Search({ searchParams }: { searchParams: Promise<{ q?: string | string[]; type?: string | string[] }> }) {
  const account = await requireAccount()
  const params = await searchParams
  const q = (typeof params.q === 'string' ? params.q : '').trim().slice(0, 200)
  const type = searchType(params.type)
  return (
    <main id="content" tabIndex={-1}>
      <h1 className="sr">Search</h1>
      <div className="tight">
        {/* next/form: a search changes the page in place, where a plain form loaded the whole of it again */}
        <Form className="find" role="search" action="/">
          <label className="sr" htmlFor="q">Search for a title</label>
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></svg>
          <SearchField key={q} q={q} type={type} />
          {type !== 'all' && <input type="hidden" name="type" value={type} />}
          <button className="sr">Search</button>
        </Form>
        <nav className="chips" aria-label="Media Type">
          {TABS.map(([value, name]) => (
            <Link key={value} href={{ pathname: '/', query: { ...(q && { q }), ...(value !== 'all' && { type: value }) } }} aria-current={value === type ? 'page' : undefined}>
              {name}
            </Link>
          ))}
        </nav>
      </div>
      {!q && <Recent admin={account.role === 'admin'} />}
      {/* TMDB can take seconds with nothing cached: the search field and the Requests above do not wait for it */}
      {!q && hasKey() && <Suspense><Shelves /></Suspense>}
      {/* the sources take a second or more: the field and the tabs show at once. The key brings Searching back at each new search */}
      {q.length >= 2 && <Suspense key={`${type} ${q}`} fallback={<p className="said" role="status">Searching…</p>}><Found q={q} type={type} account={account} /></Suspense>}
    </main>
  )
}

/** What a search found, and the whole series and authors it may mean. */
async function Found({ q, type, account }: { q: string; type: ReturnType<typeof searchType>; account: Account }) {
  const [results, groups] = await Promise.all([search(q, type), isBookType(type) ? findGroups(q) : null])
  // a whole author as audiobooks is the Admin's alone; anyone may ask for one as ebooks
  const wholeAuthor = type !== 'audiobook' || account.role === 'admin'
  return (
    <>
      {groups && (wholeAuthor ? groups.authors.length : 0) + groups.series.length > 0 && (
        <nav className="chips" aria-label="Whole series and authors">
          {groups.series.map((s) => (
            <Link key={`s${s.id}`} href={`/title/${type}/${s.id}?scope=series`}>{s.name}, series{s.author && ` by ${s.author}`}</Link>
          ))}
          {wholeAuthor && groups.authors.map((a) => <Link key={`a${a.id}`} href={`/title/${type}/${a.id}?scope=author`}>Everything by {a.name}</Link>)}
        </nav>
      )}
      {results.length ? (
        <>
          <p className="said" role="status">{results.length} {results.length === 1 ? 'title' : 'titles'} for {q}</p>
          <ul className={type === 'podcast' ? 'grid real' : 'grid'}>
            {results.map((r, i) => <Result key={`${r.mediaType}${r.albumMbid ?? titleId(r)}`} result={r} q={q} eager={i < 6} />)}
          </ul>
        </>
      ) : <p className="said" role="status">Nothing found. If you expected results, try again in a few minutes.</p>}
    </>
  )
}

/** Before anything is typed: the newest Requests, each with its status. */
function Recent({ admin }: { admin: boolean }) {
  const requests = listRequests(12).map(requestFor(admin))
  if (!requests.length) return null
  return (
    <Row name="Recent Requests" list="strip wide" more={<Link href="/requests">All Requests</Link>}>
      {requests.map((r, i) => (
        <li key={r.id}>
          <Link className="req" prefetch={false} href={`/requests/${r.id}`}>
            {r.poster ? <img src={shown(r.poster, 'thumb')!} alt="" loading={i < 4 ? undefined : 'lazy'} decoding="async" /> : <span />}
            <span>
              <b>{r.title}</b>
              <small>{titleLine(r)}</small>
              <small>Requested by {r.requestedBy}</small>
              <span className={`is st-${r.status}`}>{STATUS[r.status]}{r.percent !== null && ` ${r.percent}%`}</span>
              {r.percent !== null && <progress max={100} value={r.percent} aria-label={`Downloading ${r.title}`}>{r.percent}%</progress>}
              {r.stuckReason && <span className="is stuck">Stuck</span>}
            </span>
          </Link>
        </li>
      ))}
    </Row>
  )
}

/** Under them, from TMDB: what is popular and upcoming that nobody has requested yet, then movies, shows, genres and studios. A row TMDB cannot give is left out. */
async function Shelves() {
  const or = <T,>(ask: Promise<T[]>) => ask.catch((error): T[] => logged(error) ?? [])
  // movies and shows in turn, so neither fills the start of the row
  const mixed = async (ask: typeof trending) => {
    const [movies, shows] = await Promise.all((['movie', 'tv'] as const).map((type) => or(ask(type))))
    const turns = Array.from({ length: Math.max(movies.length, shows.length) }, (_, i) => [movies[i], shows[i]]).flat().filter(Boolean)
    return tagged(turns).filter((t) => !t.request)
  }
  const [liked, soon, movies, shows, movieGenres, showGenres] = await Promise.all([
    mixed(trending), mixed(upcoming), or(popular('movie')), or(popular('tv')), or(genreTiles('movie')), or(genreTiles('tv')),
  ])
  const tiles = (type: Kind, list: typeof movieGenres) => list.map((g) => ({ href: `/discover/${type}/${g.id}`, name: g.name, picture: g.picture }))
  return (
    <>
      <Shelf name="Popular" items={liked} eager={6} />
      <Shelf name="Upcoming" items={soon} />
      <Shelf name="Movies" items={tagged(movies)} />
      <Tiles name="Movies by genre" tiles={tiles('movie', movieGenres)} />
      {movies.length > 0 && <Tiles name="Studios" tiles={STUDIOS.map(([id, name]) => ({ href: `/discover/studio/${id}`, name }))} />}
      <Shelf name="TV shows" items={tagged(shows)} />
      <Tiles name="Shows by genre" tiles={tiles('tv', showGenres)} />
    </>
  )
}

/** Every card opens a page: the Request when there is one, the title's own page when not. */
function Result({ result, q, eager }: { result: SearchResult; q: string; eager: boolean }) {
  const { mediaType, title, author, year, poster, request, owned } = result
  // an album leads to its artist's page with itself ticked
  const query = mediaType === 'podcast' || mediaType === 'manga' ? `?${new URLSearchParams({ q })}` : result.albumMbid ? `?album=${result.albumMbid}` : ''
  return (
    <li>
      <Link className="t" prefetch={false} href={request ? `/requests/${request.id}` : `/title/${mediaType}/${titleId(result)}${query}`}>
        <Poster src={poster} title={title} eager={eager}>
          {request && <span className={`tag ${request.status}`}>{STATUS[request.status]}{request.percent !== null && ` ${request.percent}%`}</span>}
          {!request && owned && <span className="tag available">{STATUS.available}</span>}
        </Poster>
        <span className="words"><b>{title}</b>{[author, year, MEDIA_TYPES[mediaType]].filter(Boolean).join(', ')}</span>
      </Link>
    </li>
  )
}
