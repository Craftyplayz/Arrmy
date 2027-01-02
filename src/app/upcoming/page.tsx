import Link from 'next/link'
import { requireAccount } from '../../lib/auth/session.ts'
import { db } from '../../lib/db.ts'
import { shown } from '../../lib/img.ts'
import { upcoming } from '../../lib/requests/upcoming.ts'
import { dayOf } from '../../lib/requests/upcomingrules.ts'

export const metadata = { title: 'Upcoming · Arrmy' }

// a day is a date, so it is written as it is, whatever the time zone
const part = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' })
const full = part({ weekday: 'long', day: 'numeric', month: 'long' }), weekday = part({ weekday: 'long' }), month = part({ month: 'long' })

export default async function Upcoming() {
  await requireAccount()
  const { entries, notes } = await upcoming()
  const requests = new Map((db().prepare("SELECT id, media_type, external_id, poster FROM requests WHERE media_type IN ('movie', 'tv')").all() as
    { id: number; media_type: string; external_id: number; poster: string | null }[]).map((r) => [`${r.media_type} ${r.external_id}`, r]))
  const today = Date.parse(dayOf(Date.now()))
  return (
    <main id="content" tabIndex={-1}>
      <h1 className="page-h">Upcoming</h1>
      <div className="days">
        {notes.map((note) => <p key={note} className="alert">{note}</p>)}
        {!entries.length && <p className="in">Nothing requested comes out in the next 30 days.</p>}
        {[...new Set(entries.map((e) => e.day))].map((day) => {
          const date = new Date(day), away = Math.round((date.getTime() - today) / 86_400_000)
          return (
            <section key={day} className={away ? 'day' : 'day today'} aria-labelledby={day}>
              <h2 id={day}>
                <time dateTime={day} className="sr">{full.format(date)}</time>
                <b aria-hidden="true">{date.getUTCDate()}</b>
                <span aria-hidden="true">{weekday.format(date)}, {month.format(date)}</span>
                <em>{away === 0 ? 'Today' : away === 1 ? 'Tomorrow' : `In ${away} days`}</em>
              </h2>
              <ul>
                {entries.filter((e) => e.day === day).map((e) => {
                  const request = requests.get(`${e.mediaType} ${e.externalId}`)
                  return (
                    <li key={`${e.mediaType} ${e.externalId}`} className="due">
                      {request?.poster ? <img src={shown(request.poster, 'thumb')!} alt="" loading="lazy" decoding="async" /> : <span />}
                      <div>
                        <h3>{request ? <Link href={`/requests/${request.id}`}>{e.title}</Link> : e.title}</h3>
                        <p>{e.detail}</p>
                      </div>
                    </li>
                  )
                })}
              </ul>
            </section>
          )
        })}
      </div>
    </main>
  )
}
