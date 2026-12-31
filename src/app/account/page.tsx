import { requireAccount } from '../../lib/auth/session.ts'
import { lookFor } from '../../lib/devices/files.ts'
import { deviceOf, sends } from '../../lib/devices/index.ts'
import { when } from '../requests/view.ts'
import { ActionForm } from '../sign-in/ActionForm.tsx'
import { codeAction, sendAction, unlinkAction } from './actions.ts'

export const metadata = { title: 'Account · Arrmy' }

const GAPS = { display: 'grid', gap: 26 }
const at = (ms: number) => { const iso = new Date(ms).toISOString(); return <time dateTime={iso}>{when(iso)}</time> }

export default async function AccountPage() {
  const account = await requireAccount()
  const device = deviceOf(account.id), on = sends(account.id), skipped = device ? (await lookFor(account)).skipped : null
  return (
    <main id="content" tabIndex={-1} className="compact">
      <div className="page">
        <h1>Account</h1>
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
        </div>
      </div>
    </main>
  )
}
