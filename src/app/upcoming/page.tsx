import Link from 'next/link'
import { requireAccount } from '../../lib/auth/session.ts'
import { db } from '../../lib/db.ts'
import { upcoming } from '../../lib/requests/upcoming.ts'

export const metadata = { title: 'Upcoming · Arrmy' }

// a day is a date, so it is written as it is, whatever the time zone
const heading = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })

export default async function Upcoming() {
  await requireAccount()
  const { entries, notes } = await upcoming()
  const requests = new Map((db().prepare("SELECT id, media_type, external_id FROM requests WHERE media_type IN ('movie', 'tv')").all() as
    { id: number; media_type: string; external_id: number }[]).map((r) => [`${r.media_type} ${r.external_id}`, r.id]))
  return (
    <main id="content" tabIndex={-1} className="compact">
      <div className="page">
        <h1>Upcoming</h1>
        {notes.map((note) => <p key={note} className="alert">{note}</p>)}
        {!entries.length && <p className="in">Nothing requested comes out in the next 30 days.</p>}
        <div className="cols">
          {[...new Set(entries.map((e) => e.day))].map((day) => (
            <section key={day} aria-labelledby={day}>
              <h2 id={day}><time dateTime={day}>{heading.format(new Date(day))}</time></h2>
              <ul className="lines">
                {entries.filter((e) => e.day === day).map((e) => {
                  const id = requests.get(`${e.mediaType} ${e.externalId}`)
                  return (
                    <li key={`${e.mediaType} ${e.externalId}`}>
                      <b>{id ? <Link href={`/requests/${id}`}>{e.title}</Link> : e.title}</b> {e.detail}
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </main>
  )
}
