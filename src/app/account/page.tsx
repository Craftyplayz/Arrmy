import Link from 'next/link'
import { requireAccount } from '../../lib/auth/session.ts'
import { calendarMadeAt } from '../../lib/calendar.ts'
import { lookFor } from '../../lib/devices/files.ts'
import { deviceOf, sends } from '../../lib/devices/index.ts'
import type { Source } from '../../lib/requests/watchlistrules.ts'
import { offered, watchlistsOf } from '../../lib/requests/watchlists.ts'
import { when } from '../requests/view.ts'
import { ActionForm } from '../sign-in/ActionForm.tsx'
import { calendarAction, codeAction, linkWatchlistAction, removeCalendarAction, sendAction, unlinkAction, unlinkWatchlistAction } from './actions.ts'

export const metadata = { title: 'Account · Arrmy' }

const GAPS = { display: 'grid', gap: 26 }
const at = (ms: number) => { const iso = new Date(ms).toISOString(); return <time dateTime={iso}>{when(iso)}</time> }

const LISTS: Record<Source, { name: string; note: string }> = {
  trakt: { name: 'Trakt watchlist', note: 'The watchlist must be public on Trakt.' },
  plex: { name: 'Plex watchlist RSS link', note: 'In Plex: Account settings, Watchlist, RSS. Plex needs a Plex Pass for it.' },
  'plex-own': { name: 'The Plex watchlist of the server owner', note: 'Read with the Plex token Arrmy already has.' },
}

export default async function AccountPage() {
  const account = await requireAccount()
  const device = deviceOf(account.id), on = sends(account.id), skipped = device ? (await lookFor(account)).skipped : null
  const calendar = calendarMadeAt(account.id)
  const can = offered(account), linked = new Map(watchlistsOf(account).map((w) => [w.source, w]))
  return (
    <main id="content" tabIndex={-1} className="compact">
      <div className="page">
        <h1>Account</h1>
        <p className="in"><Link href="/account/year">Your year</Link></p>
        <div style={GAPS}>
          {device && (
            <section aria-labelledby="device" style={GAPS}>
              <h2 id="device">{device.name}</h2>
              <p className="in">Linked {at(device.created_at)}. {device.seen_at ? <>Last sync {at(device.seen_at)}.</> : 'It has not synced yet.'}</p>
              <ActionForm action={sendAction} submit={on ? 'Turn off' : 'Turn on'}>
                <h3>Send my Requests to this device: {on ? 'on' : 'off'}</h3>
                <p className="in">Ebooks, comics and manga you requested, once they are Available.</p>
                {!!skipped && <p className="in">{skipped} of your ebooks {skipped === 1 ? 'has' : 'have'} no EPUB file and {skipped === 1 ? 'is' : 'are'} not sent.</p>}
                <input type="hidden" name="on" value={on ? 'no' : 'yes'} />
              </ActionForm>
              <ActionForm action={unlinkAction} submit="Unlink">
                <h3>Unlink {device.name}</h3>
                <p className="in">It gets nothing more from Arrmy. What is on it stays.</p>
              </ActionForm>
            </section>
          )}
          <section aria-labelledby="link">
            <h2 id="link">Link a device</h2>
            <p className="in">A Kindle with KOReader and the Arrmy plugin can fetch the ebooks, comics and manga you request.{device && ` Linking another one replaces ${device.name}.`}</p>
            <ActionForm action={codeAction} submit="Show a code" />
          </section>
          <section aria-labelledby="calendar">
            <h2 id="calendar">Calendar</h2>
            <p className="in">Upcoming movies and shows in your own calendar app. Anyone with the link can see them.{!!calendar && <> Your link was made {at(calendar)}. A new one stops the old one.</>}</p>
            <ActionForm action={calendarAction} submit="Make a calendar link" />
            {!!calendar && <ActionForm action={removeCalendarAction} submit="Delete the link" />}
          </section>
          <section aria-labelledby="watchlists" style={GAPS}>
            <h2 id="watchlists">Watchlists</h2>
            <p className="in">Movies and shows you add to a linked watchlist are requested in your name. What is on it at its first read, a few minutes after linking at most, is not.</p>
            {(Object.keys(LISTS) as Source[]).filter((source) => can[source]).map((source) => {
              const list = linked.get(source), { name, note } = LISTS[source]
              return (
                <div key={source}>
                  <h3>{name}: {list ? 'linked' : 'not linked'}</h3>
                  <p className="in">{note}</p>
                  {list && (
                    <p className="in">
                      {list.readAt ? <>Last read {at(list.readAt)}.</> : 'Not read yet.'} {list.requested} {list.requested === 1 ? 'title' : 'titles'} requested.
                      {!!list.readAt && !list.baselined && ' The list is empty so far: what is first found on it is not requested.'}
                    </p>
                  )}
                  {list?.error && <p className="alert">{list.error}</p>}
                  <ActionForm action={linkWatchlistAction} submit="Save" className="new">
                    <input type="hidden" name="source" value={source} />
                    {source === 'plex-own'
                      ? <label className="tick"><input type="checkbox" name="own" value="yes" defaultChecked={!!list} />My own Plex watchlist</label>
                      : <label>{source === 'trakt' ? 'Trakt username or profile address' : 'RSS link'}<input name="list" required maxLength={200} autoComplete="off" autoCapitalize="none" spellCheck={false} defaultValue={list?.ref} /></label>}
                  </ActionForm>
                  {list && (
                    <ActionForm action={unlinkWatchlistAction} submit="Unlink">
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
