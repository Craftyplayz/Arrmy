import Link from 'next/link'
import { Suspense } from 'react'
import { type Account, requireAccount } from '../../lib/auth/session.ts'
import { calendarMadeAt } from '../../lib/calendar.ts'
import { lookFor } from '../../lib/devices/files.ts'
import { deviceOf, sends } from '../../lib/devices/index.ts'
import type { Source } from '../../lib/requests/watchlistrules.ts'
import { offered, watchlistsOf } from '../../lib/requests/watchlists.ts'
import { watchedIn } from '../../lib/year.ts'
import { hours, yearOf } from '../../lib/yearrules.ts'
import { when } from '../requests/view.ts'
import { ActionForm } from '../sign-in/ActionForm.tsx'
import { calendarAction, codeAction, linkWatchlistAction, removeCalendarAction, sendAction, unlinkAction, unlinkWatchlistAction } from './actions.ts'

export const metadata = { title: 'Account · Arrmy' }

const at = (ms: number) => { const iso = new Date(ms).toISOString(); return <time dateTime={iso}>{when(iso)}</time> }
const Flag = ({ on, yes, no }: { on: boolean; yes: string; no: string }) => <span className={`flag ${on ? 'on' : 'off'}`}>{on ? yes : no}</span>

const LISTS: Record<Source, { name: string; note: string }> = {
  trakt: { name: 'Trakt watchlist', note: 'The watchlist must be public on Trakt.' },
  plex: { name: 'Plex watchlist RSS link', note: 'In Plex: Account settings, Watchlist, RSS. Plex needs a Plex Pass for it.' },
  'plex-own': { name: 'The Plex watchlist of the server owner', note: 'Read with the Plex token Arrmy already has.' },
}

/** Reads the whole books folder and asks Mangarr and Kapowarr, for one sentence: the page does not wait for it. */
async function Skipped({ account }: { account: Account }) {
  const { skipped } = await lookFor(account)
  return !!skipped && ` ${skipped} of your ebooks ${skipped === 1 ? 'has' : 'have'} no EPUB file and ${skipped === 1 ? 'is' : 'are'} not sent.`
}

export default async function AccountPage() {
  const account = await requireAccount()
  const device = deviceOf(account.id), on = sends(account.id)
  const calendar = calendarMadeAt(account.id)
  const can = offered(account), linked = new Map(watchlistsOf(account).map((w) => [w.source, w]))
  // only what Arrmy has itself: listening is asked of Audiobookshelf, and that waits for the year's own page
  const year = yearOf(undefined, new Date()), seen = watchedIn(account, year)
  return (
    <main id="content" tabIndex={-1}>
      <div className="acct">
        <header className="who">
          <span className="avatar" aria-hidden="true">{account.username[0]}</span>
          <div><h1>{account.username}</h1><p>{account.role === 'admin' ? 'Admin' : 'Requester'}</p></div>
        </header>

        <Link className="year" href="/account/year">
          {!!seen?.plays && <><span><b>{hours(seen.seconds)}</b>hours watched</span><span><b>{seen.films}</b>films</span><span><b>{seen.shows}</b>shows</span></>}
          <em>Your year: {year}</em>
        </Link>

        <div className="cards">
          <section className="card" aria-labelledby="device">
            <h2 id="device">{device ? device.name : 'Device'} <Flag on={!!device} yes="Linked" no="Not linked" /></h2>
            {device ? (
              <>
                <p>Linked {at(device.created_at)}. {device.seen_at ? <>Last sync {at(device.seen_at)}.</> : 'It has not synced yet.'}</p>
                <hr />
                <ActionForm action={sendAction} submit={on ? 'Turn off' : 'Turn on'} button="btn sm">
                  <h3>Send my Requests to this device <Flag on={on} yes="On" no="Off" /></h3>
                  <small>Ebooks, comics and manga you requested, once they are Available.{device && <Suspense><Skipped account={account} /></Suspense>}</small>
                  <input type="hidden" name="on" value={on ? 'no' : 'yes'} />
                </ActionForm>
                <hr />
                <ActionForm action={codeAction} submit="Link another device" button="btn sm">
                  <small>Linking another one replaces {device.name}.</small>
                </ActionForm>
                <ActionForm action={unlinkAction} submit={`Unlink ${device.name}`} button="btn sm quiet">
                  <small>It gets nothing more from Arrmy. What is on it stays.</small>
                </ActionForm>
              </>
            ) : (
              <>
                <p>A Kindle with KOReader and the Arrmy plugin can fetch the ebooks, comics and manga you request.</p>
                <ActionForm action={codeAction} submit="Show a code" button="btn sm" />
              </>
            )}
          </section>

          <section className="card" aria-labelledby="calendar">
            <h2 id="calendar">Calendar <Flag on={!!calendar} yes="On" no="Off" /></h2>
            <p>Upcoming movies and shows in your own calendar app. Anyone with the link can see them.</p>
            {!!calendar && <small>Your link was made {at(calendar)}. A new one stops the old one.</small>}
            <hr />
            <ActionForm action={calendarAction} submit={calendar ? 'Make a new link' : 'Make a calendar link'} button="btn sm" />
            {!!calendar && <ActionForm action={removeCalendarAction} submit="Delete the link" button="btn sm quiet" />}
          </section>

          <section className="card" aria-labelledby="watchlists">
            <h2 id="watchlists">Watchlists</h2>
            <p>Movies and shows you add to a linked watchlist are requested in your name. What is on it at its first read, a few minutes after linking at most, is not.</p>
            {(Object.keys(LISTS) as Source[]).filter((source) => can[source]).map((source) => {
              const list = linked.get(source), { name, note } = LISTS[source]
              return (
                <div key={source} className="list">
                  <hr />
                  <h3>{name} <Flag on={!!list} yes="Linked" no="Not linked" /></h3>
                  <small>{note}</small>
                  {list && (
                    <small>
                      {list.readAt ? <>Last read {at(list.readAt)}.</> : 'Not read yet.'} {list.requested} {list.requested === 1 ? 'title' : 'titles'} requested.
                      {!!list.readAt && !list.baselined && ' The list is empty so far: what is first found on it is not requested.'}
                    </small>
                  )}
                  {list?.error && <p className="alert">{list.error}</p>}
                  <ActionForm action={linkWatchlistAction} submit="Save" className="new" button="btn sm">
                    <input type="hidden" name="source" value={source} />
                    {source === 'plex-own'
                      ? <label className="tick"><input type="checkbox" name="own" value="yes" defaultChecked={!!list} />My own Plex watchlist</label>
                      : <label>{source === 'trakt' ? 'Trakt username or profile address' : 'RSS link'}<input name="list" required maxLength={200} autoComplete="off" autoCapitalize="none" spellCheck={false} defaultValue={list?.ref} /></label>}
                  </ActionForm>
                  {list && (
                    <ActionForm action={unlinkWatchlistAction} submit="Unlink" button="btn sm quiet">
                      <input type="hidden" name="source" value={source} />
                    </ActionForm>
                  )}
                </div>
              )
            })}
          </section>
        </div>
      </div>
    </main>
  )
}
