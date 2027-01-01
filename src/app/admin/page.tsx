import Link from 'next/link'
import { auditLog } from '../../lib/audit.ts'
import { requireAdmin } from '../../lib/auth/session.ts'
import { diskForecast, doctarrBudget, doctarrRuns } from '../../lib/doctarr/index.ts'
import { shown } from '../../lib/img.ts'
import { listProblems } from '../../lib/problems.ts'
import { publicUrl } from '../../lib/publicUrl.ts'
import { couldGoList, indexersSeen, stuck } from '../../lib/requests/index.ts'
import { appsStatus, wiringStatus } from '../../lib/wiring/status.ts'
import { Manage, Remove } from '../requests/Manage.tsx'
import { size, when } from '../requests/view.ts'
import { AccountsPanel } from './accounts/AccountsPanel.tsx'
import { Cases, Resolved, Runs } from './Problems.tsx'
import { SettingsLog } from './SettingsLog.tsx'

export const metadata = { title: 'Admin · Arrmy' }

// name, public subdomain and path; an app not listed here is not published
const APPS: Record<string, { name: string; host?: [string, string?] }> = {
  radarr: { name: 'Radarr', host: ['radarr'] },
  sonarr: { name: 'Sonarr', host: ['sonarr'] },
  lidarr: { name: 'Lidarr', host: ['lidarr'] },
  prowlarr: { name: 'Prowlarr', host: ['prowlarr'] },
  qbittorrent: { name: 'qBittorrent', host: ['qbit'] },
  bazarr: { name: 'Bazarr', host: ['bazarr'] },
  sabnzbd: { name: 'SABnzbd', host: ['sabnzbd'] },
  lazylibrarian: { name: 'LazyLibrarian', host: ['lazylibrarian'] },
  kavita: { name: 'Kavita', host: ['kavita'] },
  mangarr: { name: 'Mangarr', host: ['mangarr'] },
  suwayomi: { name: 'Suwayomi' },
  kapowarr: { name: 'Kapowarr', host: ['kapowarr'] },
  gluetun: { name: 'VPN (gluetun)' },
  plex: { name: 'Plex', host: ['plex', '/web'] },
  audiobookshelf: { name: 'Audiobookshelf', host: ['books'] },
}

const AUDIT_SHOWN = 100

export default async function Admin() {
  await requireAdmin()
  // the list needs Radarr and Sonarr: with one down there is no list, and the notices say which
  const [{ notices, requests }, apps, disks, couldGo] = await Promise.all([stuck(), appsStatus(), diskForecast(), couldGoList().catch(() => [])])
  const indexers = indexersSeen()
  const problems = listProblems(true)
  const open = problems.filter((p) => p.status !== 'resolved'), resolved = problems.filter((p) => p.status === 'resolved').slice(0, 20)
  const wiring = wiringStatus(), budget = doctarrBudget(), runs = doctarrRuns()
  const needsAdmin = open.filter((p) => p.status === 'needs-admin'), watched = open.filter((p) => p.status !== 'needs-admin')
  const down = apps.filter((a) => !a.up).length, wiringFailed = wiring.filter((step) => !step.ok).length
  const needs = needsAdmin.length + requests.length
  return (
    <main id="content" tabIndex={-1} className="compact">
      <div className="page">
        <h1>Admin</h1>
        <div className="cols">
          <div className="main-col">
            <section className="needs" aria-labelledby="needs">
              <h2 id="needs">Needs you {needs > 0 && <span className="count">{needs}</span>}</h2>
              {[...notices, ...disks.filter((d) => d.soon).map((d) => d.says), ...indexers.filter((i) => i.poor).map((i) => `Few releases from ${i.indexer} finish: ${i.finished} of ${i.grabbed}. Consider switching it off in Prowlarr.`)].map((notice) => <p key={notice} className="alert" role="alert">{notice}</p>)}
              <Cases problems={needsAdmin} />
              {requests.map(({ request, reason }) => (
                <article key={request.id} className="case">
                  {request.poster ? <img src={shown(request.poster)!} alt={`Poster of ${request.title}`} loading="lazy" /> : <span />}
                  <div>
                    <p className="meta"><span className="flag stuck">Stuck</span>Request</p>
                    <h3><Link href={`/requests/${request.id}`}>{request.title}{request.year ? ` (${request.year})` : ''}</Link></h3>
                    <p>{reason}</p>
                  </div>
                  <div className="wide"><Manage id={request.id} title={request.title} mediaType={request.mediaType} /></div>
                </article>
              ))}
              {!needs && <p className="muted">Nothing needs you.</p>}
            </section>

            {watched.length > 0 && (
              <section aria-labelledby="watched">
                <h2 id="watched">Being looked at</h2>
                <Cases problems={watched} />
              </section>
            )}

            {couldGo.length > 0 && (
              <section aria-labelledby="could-go">
                <h2 id="could-go">Could go</h2>
                <details>
                  <summary>{couldGo.length} {couldGo.length === 1 ? 'title' : 'titles'} not played for 6 months, using {size(couldGo.reduce((sum, t) => sum + t.bytes, 0))}</summary>
                  <ul className="lines">
                    {couldGo.map((t) => (
                      <li key={t.id}>
                        <b><Link href={`/requests/${t.id}`}>{t.title}{t.year ? ` (${t.year})` : ''}</Link></b> {size(t.bytes)}, {t.lastWatched ? <>last played <time dateTime={new Date(t.lastWatched).toISOString()}>{when(new Date(t.lastWatched).toISOString())}</time></> : 'never played'}
                        <Remove id={t.id} title={t.title} mediaType={t.mediaType} />
                      </li>
                    ))}
                  </ul>
                </details>
              </section>
            )}

            <section aria-labelledby="doctarr">
              <h2 id="doctarr">Doctarr runs</h2>
              <p className="in">
                {budget.today} of {budget.dailyLimit} investigations used in the last 24 hours.
                {budget.running === null ? ' Nothing is being looked at.' : ` Looking at Problem ${budget.running} now.`}
              </p>
              {runs.length > 0 && <details><summary>{runs.length} {runs.length === 1 ? 'run' : 'runs'}</summary><Runs runs={runs} /></details>}
            </section>

            {resolved.length > 0 && (
              <section aria-labelledby="resolved">
                <h2 id="resolved">Resolved Problems</h2>
                <details><summary>{resolved.length} resolved</summary><Resolved problems={resolved} /></details>
              </section>
            )}
          </div>

          <div className="side">
            <section aria-labelledby="apps">
              <h2 id="apps">Connected apps</h2>
              <details open={down > 0}>
                <summary>{apps.length - down} of {apps.length} up</summary>
                <ul className="apps">
                  {apps.map(({ app, up, version, error }) => {
                    const { name, host } = APPS[app] ?? { name: app }
                    const url = host && publicUrl(...host)
                    return (
                      <li key={app} className={up ? undefined : 'down'}>
                        {url ? <a href={url}>{name}</a> : <span className="n">{name}</span>}
                        <span className="v">{version}</span>
                        <span>{up ? 'Up' : 'Down'}</span>
                        {!up && <span className="why">{error}</span>}
                      </li>
                    )
                  })}
                </ul>
              </details>
              {publicUrl('grafana') && (
                <p className="in"><a href={publicUrl('grafana')!}>Open Grafana</a> for graphs and every container's logs. <a href={publicUrl('tautulli')!}>Open Tautulli</a> for who watched what in Plex.</p>
              )}
              {indexers.length > 0 && (
                <details>
                  <summary>Indexers: {indexers.length} used</summary>
                  <table>
                    <thead><tr><th scope="col">Indexer</th><th scope="col">Grabbed</th><th scope="col">Finished</th></tr></thead>
                    <tbody>
                      {indexers.map((i) => <tr key={i.indexer} className={i.poor ? 'bad' : undefined}><td>{i.indexer}</td><td>{i.grabbed}</td><td>{i.finished}</td></tr>)}
                    </tbody>
                  </table>
                </details>
              )}
              {wiring.length ? (
                <details open={wiringFailed > 0}>
                  <summary>The Wiring: {wiringFailed ? `${wiringFailed} of ${wiring.length} steps failed` : `${wiring.length} steps done`}</summary>
                  <ul className="lines">
                    {wiring.map((step) => (
                      <li key={step.step} className={step.ok ? undefined : 'bad'}>
                        {step.step}: {step.ok ? 'done' : `failed: ${step.error}`} (<time dateTime={step.at}>{when(step.at)}</time>)
                      </li>
                    ))}
                  </ul>
                </details>
              ) : <p className="muted">The Wiring has not run yet.</p>}
            </section>

            {disks.length > 0 && (
              <section aria-labelledby="disks">
                <h2 id="disks">Disk space</h2>
                {disks.map((d) => <p key={d.name} className="in">{d.says}</p>)}
              </section>
            )}

            <p className="in"><Link href="/admin/audiobooks">Audiobooks missing a cover or chapters</Link></p>

          </div>

          <div className="full"><details className="people-fold"><summary>Accounts</summary><AccountsPanel /></details></div>

          <div className="full"><SettingsLog /></div>

          <section className="full" aria-labelledby="audit">
            <h2 id="audit">Audit log</h2>
            <details>
              <summary>The newest {AUDIT_SHOWN} sign-ins and actions</summary>
              <div className="scroll" tabIndex={0} role="region" aria-label="Audit log">
                <table>
                  <thead><tr><th scope="col">When</th><th scope="col">Who</th><th scope="col">What</th><th scope="col">Detail</th></tr></thead>
                  <tbody>
                    {auditLog(AUDIT_SHOWN).map((entry, i) => (
                      <tr key={i}>
                        <td><time dateTime={entry.at}>{when(entry.at)}</time></td><td>{entry.actor}</td><td>{entry.action}</td><td className="wrap">{entry.detail}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </section>
        </div>
      </div>
    </main>
  )
}
