import Link from 'next/link'
import { auditLog } from '../../lib/audit.ts'
import { requireAdmin } from '../../lib/auth/session.ts'
import { doctarrBudget, doctarrRuns } from '../../lib/doctarr/index.ts'
import { listProblems } from '../../lib/problems.ts'
import { publicUrl } from '../../lib/publicUrl.ts'
import { stuck } from '../../lib/requests/index.ts'
import { appsStatus, wiringStatus } from '../../lib/wiring/status.ts'
import { Manage } from '../requests/Manage.tsx'
import { when } from '../requests/view.ts'
import { AccountsPanel } from './accounts/AccountsPanel.tsx'
import { Problems, Runs } from './Problems.tsx'
import { SettingsLog } from './SettingsLog.tsx'

export const metadata = { title: 'Admin · Arrmy' }

// name, public subdomain and path; an app not listed here is not published
const APPS: Record<string, { name: string; host?: [string, string?] }> = {
  radarr: { name: 'Radarr', host: ['radarr'] },
  sonarr: { name: 'Sonarr', host: ['sonarr'] },
  prowlarr: { name: 'Prowlarr', host: ['prowlarr'] },
  qbittorrent: { name: 'qBittorrent', host: ['qbit'] },
  bazarr: { name: 'Bazarr' },
  sabnzbd: { name: 'SABnzbd' },
  lazylibrarian: { name: 'LazyLibrarian' },
  kavita: { name: 'Kavita' },
  gluetun: { name: 'VPN (gluetun)' },
  plex: { name: 'Plex', host: ['plex', '/web'] },
  audiobookshelf: { name: 'Audiobookshelf', host: ['books'] },
}

const AUDIT_SHOWN = 100

export default async function Admin() {
  await requireAdmin()
  const [{ notices, requests }, apps] = await Promise.all([stuck(), appsStatus()])
  const problems = listProblems(true)
  const open = problems.filter((p) => p.status !== 'resolved'), resolved = problems.filter((p) => p.status === 'resolved').slice(0, 20)
  const wiring = wiringStatus(), budget = doctarrBudget(), runs = doctarrRuns()
  return (
    <main>
      <h1>Admin</h1>

      <section aria-labelledby="stuck">
        <h2 id="stuck">Stuck</h2>
        {notices.map((notice) => <p key={notice} role="alert">{notice}</p>)}
        {requests.length ? (
          <ul className="stuck">
            {requests.map(({ request, reason }) => (
              <li key={request.id}>
                <h3><Link href={`/requests/${request.id}`}>{request.title}{request.year ? ` (${request.year})` : ''}</Link></h3>
                <p>{reason}</p>
                <Manage id={request.id} title={request.title} />
              </li>
            ))}
          </ul>
        ) : <p>No Request is Stuck.</p>}
      </section>

      <section aria-labelledby="problems">
        <h2 id="problems">Problems</h2>
        <Problems problems={[...open, ...resolved]} />
      </section>

      <AccountsPanel />

      <section aria-labelledby="apps">
        <h2 id="apps">Connected apps</h2>
        <table className="apps">
          <thead><tr><th scope="col">App</th><th scope="col">State</th><th scope="col">Version</th><th scope="col">Link</th></tr></thead>
          <tbody>
            {apps.map(({ app, up, version, error }) => {
              const { name, host } = APPS[app] ?? { name: app }
              const url = host && publicUrl(...host)
              return (
                <tr key={app} data-up={up}>
                  <th scope="row">{name}</th>
                  <td>{up ? 'Up' : `Down: ${error}`}</td>
                  <td>{version}</td>
                  <td>{url && <a href={url}>Open {name}</a>}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {publicUrl('grafana') && (
          <p><a href={publicUrl('grafana')!}>Open Grafana</a> for graphs and every container's logs. <a href={publicUrl('tautulli')!}>Open Tautulli</a> for who watched what in Plex.</p>
        )}
        <h3>The Wiring</h3>
        {wiring.length ? (
          <ul className="wiring">
            {wiring.map((step) => (
              <li key={step.step} data-ok={step.ok}>
                {step.step}: {step.ok ? 'done' : `failed: ${step.error}`} (<time dateTime={step.at}>{when(step.at)}</time>)
              </li>
            ))}
          </ul>
        ) : <p>The Wiring has not run yet.</p>}
      </section>

      <section aria-labelledby="doctarr">
        <h2 id="doctarr">Doctarr runs</h2>
        <p>
          {budget.today} of {budget.dailyLimit} investigations used in the last 24 hours.
          {budget.running === null ? ' Nothing is being looked at.' : ` Looking at Problem ${budget.running} now.`}
        </p>
        {runs.length ? <Runs runs={runs} /> : <p>The Doctarr has not run yet.</p>}
      </section>

      <SettingsLog />

      <section aria-labelledby="audit">
        <h2 id="audit">Audit log</h2>
        <p>The newest {AUDIT_SHOWN} sign-ins and actions.</p>
        <table className="audit">
          <thead><tr><th scope="col">When</th><th scope="col">Who</th><th scope="col">What</th><th scope="col">Detail</th></tr></thead>
          <tbody>
            {auditLog(AUDIT_SHOWN).map((entry, i) => (
              <tr key={i}>
                <td><time dateTime={entry.at}>{when(entry.at)}</time></td><td>{entry.actor}</td><td>{entry.action}</td><td>{entry.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </main>
  )
}
