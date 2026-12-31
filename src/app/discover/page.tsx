import Link from 'next/link'
import { requireAccount } from '../../lib/auth/session.ts'
import { genres, hasKey, type Item, tagged, trending, upcoming } from '../../lib/tmdb.ts'
import { logged, NoKey, NotNow, Shelf } from './Cards.tsx'

export const metadata = { title: 'Discover · Arrmy' }

export default async function Discover() {
  const account = await requireAccount()
  return (
    <main id="content" tabIndex={-1}>
      <h1 className="page-h">Discover</h1>
      {hasKey() ? <Rows /> : <NoKey admin={account.role === 'admin'} />}
    </main>
  )
}

/** A row or genre list TMDB cannot give is left out. */
async function Rows() {
  const row = (ask: Promise<Item[]>) => ask.then(tagged).catch((error) => logged(error) ?? [])
  const [movies, shows, soon, airing, ...lists] = await Promise.all([
    row(trending('movie')), row(trending('tv')), row(upcoming('movie')), row(upcoming('tv')),
    ...(['movie', 'tv'] as const).map((type) => genres(type).then((list) => ({ type, list })).catch(logged)),
  ])
  if (![movies, shows, soon, airing].some((r) => r.length) && !lists.some(Boolean)) return <NotNow />
  return (
    <>
      <Shelf name="Trending movies" items={movies} eager={4} />
      <Shelf name="Trending shows" items={shows} />
      <Shelf name="Upcoming movies" items={soon} />
      <Shelf name="Shows on the air soon" items={airing} />
      {lists.map((genre) => genre && (
        <section className="shelf" key={genre.type}>
          <h2>{genre.type === 'movie' ? 'Movies' : 'Shows'} by genre</h2>
          <nav className="chips" aria-label={`${genre.type === 'movie' ? 'Movie' : 'Show'} genres`}>
            {genre.list.map((g) => <Link key={g.id} href={`/discover/${genre.type}/${g.id}`}>{g.name}</Link>)}
          </nav>
        </section>
      ))}
    </>
  )
}
