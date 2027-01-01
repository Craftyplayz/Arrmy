import Link from 'next/link'
import { requireAccount } from '../../../lib/auth/session.ts'
import { listenedIn, watchedIn } from '../../../lib/year.ts'
import { hours, previousYear, yearOf } from '../../../lib/yearrules.ts'

export const metadata = { title: 'Your year · Arrmy' }

export default async function YearPage({ searchParams }: { searchParams: Promise<{ year?: string | string[] }> }) {
  const account = await requireAccount()
  const year = yearOf((await searchParams).year, new Date()), before = previousYear(year)
  const linked = watchedIn(account, year), seen = linked ?? { plays: 0, seconds: 0, films: 0, shows: 0 }, heard = await listenedIn(account, year)
  const listening = typeof heard === 'object' ? heard : null
  const empty = !seen.plays && !listening?.seconds && !listening?.books && typeof heard !== 'string'
  const rows: [string, number][] = [
    ...(seen.plays ? [['Hours watched', hours(seen.seconds)], ['Films watched', seen.films], ['Shows watched', seen.shows]] as [string, number][] : []),
    ...(listening ? [['Hours listened, podcasts included', hours(listening.seconds)], ['Audiobooks finished', listening.books]] as [string, number][] : []),
  ]
  return (
    <main id="content" tabIndex={-1} className="compact">
      <div className="page">
        <h1>Your year: {year}</h1>
        {typeof heard === 'string' && <p className="alert">{heard}</p>}
        {empty ? <p className="in">Nothing watched or listened to in {year} yet.</p> : (
          <>
            {!!rows.length && (
              <table>
                <tbody>{rows.map(([name, value]) => <tr key={name}><th scope="row">{name}</th><td>{value}</td></tr>)}</tbody>
              </table>
            )}
            {linked && !seen.plays && <p className="in">Nothing watched in Plex in {year}.</p>}
          </>
        )}
        {!linked && <p className="in">The Admin has not yet set the name your account has in Plex, so watching is not counted.</p>}
        {heard === null && <p className="in">Your account has no Audiobookshelf user, so listening is not counted.</p>}
        <p className="in">
          {before && <Link href={`/account/year?year=${before}`}>{before}</Link>} <Link href="/account">Account</Link>
        </p>
      </div>
    </main>
  )
}
