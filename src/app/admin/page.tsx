import Link from 'next/link'
import { Suspense } from 'react'
import { auditLog } from '../../lib/audit.ts'
import { requireAdmin } from '../../lib/auth/session.ts'
import { diskForecast, doctarrBudget, doctarrRuns } from '../../lib/doctarr/index.ts'
import { shown } from '../../lib/img.ts'
import { listProblems, resolvedProblems } from '../../lib/problems.ts'
import { publicUrl } from '../../lib/publicUrl.ts'
import { couldGoList, indexersSeen, stuck } from '../../lib/requests/index.ts'
import { appsStatus, wiringStatus } from '../../lib/wiring/status.ts'
import { Manage, Remove } from '../requests/Manage.tsx'
import { size, when } from '../requests/view.ts'
import { AccountsPanel } from './accounts/AccountsPanel.tsx'
import { Refresh } from './dashboard/Refresh.tsx'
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
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
const used = (disk: { free: number; total: number }) => Math.round((1 - disk.free / disk.total) * 100)

type Slow = { stuck: ReturnType<typeof stuck>; apps: ReturnType<typeof appsStatus>; disks: ReturnType<typeof diskForecast>; couldGo: ReturnType<typeof couldGoList> }
type Open = ReturnType<typeof listProblems>

async function NeedsStat({ slow, needsAdmin }: { slow: Slow; needsAdmin: Open }) {
  const { requests } = await slow.stuck, needs = needsAdmin.length + requests.length
  return (
    <a className="stat" href="#needs">
      <b>{needs}</b>{needs === 1 ? 'Needs you' : 'Need you'}
      <small>{needs ? [needsAdmin.length && count(needsAdmin.length, 'Problem'), requests.length && count(requests.length, 'Stuck Request')].filter(Boolean).join(', ') : 'Nothing needs you'}</small>
    </a>
  )
}

async function AppsStat({ slow }: { slow: Slow }) {
  const apps = await slow.apps, down = apps.filter((a) => !a.up)
  return (
    <a className="stat" href="#apps">
      <b>{apps.length - down.length} <i>of {apps.length}</i></b>Apps up
      {down.length > 0 && <small className="bad">{down.map((a) => APPS[a.app]?.name ?? a.app).join(', ')} down</small>}
      {/* after a restart the apps come back within a minute: the page says so by itself, without a reload */}
      {down.length > 0 && <Refresh seconds={15} />}
    </a>
  )
}

async function DiskStat({ slow }: { slow: Slow }) {
  const media = (await slow.disks).find((d) => d.name === 'data')
  return (
    <>
      {media && (
        <a className="stat" href="#disks">
          <b>{used(media)} <i>%</i></b>Media disk used
          <progress max={100} value={used(media)} aria-label="Media disk used" />
        </a>
      )}
    </>
  )
}

/** What waits for the Admin: notices, Problems and Stuck Requests. */
async function Needs({ slow, needsAdmin, indexers }: { slow: Slow; needsAdmin: Open; indexers: ReturnType<typeof indexersSeen> }) {
  const [{ notices, requests }, disks] = await Promise.all([slow.stuck, slow.disks]), needs = needsAdmin.length + requests.length
  return (
    <section className="needs" id="needs" aria-labelledby="needs-h">
      <h2 id="needs-h">Needs you {needs > 0 && <span className="count">{needs}</span>}</h2>
      {[...notices, ...disks.filter((d) => d.soon).map((d) => d.says), ...indexers.filter((i) => i.poor).map((i) => `Few releases from ${i.indexer} finish: ${i.finished} of ${i.grabbed}. Consider switching it off in Prowlarr.`)].map((notice) => <p key={notice} className="alert" role="alert">{notice}</p>)}
      <Cases problems={needsAdmin} />
      {requests.map(({ request, reason }) => (
        <article key={request.id} className="case">
          {request.poster ? <img src={shown(request.poster, 'thumb')!} alt={`Poster of ${request.title}`} loading="lazy" decoding="async" /> : <span />}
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
  )
}

async function AppDots({ slow }: { slow: Slow }) {
  const apps = await slow.apps, down = apps.filter((a) => !a.up)
  return (
    <ul className="dots">
      {/* an app that is down comes first, on a line of its own with its error */}
      {[...down, ...apps.filter((a) => a.up)].map(({ app, up, version, error }) => {
        const { name, host } = APPS[app] ?? { name: app }
        const url = host && publicUrl(...host)
        return (
          <li key={app} className={up ? undefined : 'down'}>
            {url ? <a href={url}>{name}</a> : <b>{name}</b>}
            {up ? <span className="v">{version}</span> : <>Down<span className="why">{error}</span></>}
          </li>
        )
      })}
    </ul>
  )
}

async function Disks({ slow }: { slow: Slow }) {
  const [disks, couldGo] = await Promise.all([slow.disks, slow.couldGo])
  return (
    <>
      {(disks.length > 0 || couldGo.length > 0) && (
        <section className="panel" id="disks" aria-labelledby="disks-h">
          <h2 id="disks-h">Disk space</h2>
          {disks.map((d) => (
            <div key={d.name} className="disk">
              <progress max={100} value={used(d)} aria-label={`${d.name === 'data' ? 'Media' : 'Settings'} disk used`} />
              <p className="in">{d.says}</p>
            </div>
          ))}
          {couldGo.length > 0 && (
            <details>
              <summary>Could go: {count(couldGo.length, 'title')} not played for 6 months, using {size(couldGo.reduce((sum, t) => sum + t.bytes, 0))}</summary>
              <p className="in"><Link href="/leaving">Leaving soon</Link> shows this list with a Keep button. Only you see it for now.</p>
              <ul className="lines">
                {couldGo.map((t) => (
                  <li key={t.id}>
                    <b><Link href={`/requests/${t.id}`}>{t.title}{t.year ? ` (${t.year})` : ''}</Link></b> {size(t.bytes)}, {t.lastWatched ? <>last played <time dateTime={new Date(t.lastWatched).toISOString()}>{when(new Date(t.lastWatched).toISOString())}</time></> : 'never played'}
                    <Remove id={t.id} title={t.title} mediaType={t.mediaType} />
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}
    </>
  )
}

export default async function Admin() {
  await requireAdmin()
  // Asked now, awaited where each is shown: an app that does not answer takes 5 to 12 s, and only its own part of the page waits for it.
  // The list of Stuck Requests needs Radarr and Sonarr: with one down there is no list, and the notices say which.
  const slow: Slow = { stuck: stuck(), apps: appsStatus(), disks: diskForecast(), couldGo: couldGoList().catch(() => []) }
  for (const asked of Object.values(slow)) asked.catch(() => {}) // a failure is reported where it is awaited, not as one nobody handled
  const indexers = indexersSeen()
  const open = listProblems(), resolved = resolvedProblems(20)
  const wiring = wiringStatus(), budget = doctarrBudget(), runs = doctarrRuns()
  const needsAdmin = open.filter((p) => p.status === 'needs-admin'), watched = open.filter((p) => p.status !== 'needs-admin')
  const wiringFailed = wiring.filter((step) => !step.ok).length
  return (
    <main id="content" tabIndex={-1} className="compact">
      <div className="page">
        <div className="dhead"><h1>Admin</h1><Link href="/admin/dashboard">Dashboard</Link></div>
        {/* the four figures the Admin looks for first; each leads to its part of the page */}
        <div className="stats">
          <Suspense fallback={<a className="stat" href="#needs"><b>…</b>Needs you<small>Asking the apps</small></a>}><NeedsStat slow={slow} needsAdmin={needsAdmin} /></Suspense>
          <Suspense fallback={<a className="stat" href="#apps"><b>…</b>Apps up<small>Asking the apps</small></a>}><AppsStat slow={slow} /></Suspense>
          <Suspense><DiskStat slow={slow} /></Suspense>
          <a className="stat" href="#doctarr">
            <b>{budget.today} <i>of {budget.dailyLimit}</i></b>Doctarr investigations in 24 hours
            <small>{budget.running === null ? 'Nothing is being looked at' : `Looking at Problem ${budget.running} now`}</small>
          </a>
        </div>

        <div className="dash">
          <div>
            <Suspense fallback={<section className="needs" id="needs" aria-labelledby="needs-h"><h2 id="needs-h">Needs you</h2><Cases problems={needsAdmin} /><p className="muted" role="status">Asking the apps…</p></section>}>
              <Needs slow={slow} needsAdmin={needsAdmin} indexers={indexers} />
            </Suspense>

            {watched.length > 0 && (
              <section aria-labelledby="watched">
                <h2 id="watched">Being looked at</h2>
                <Cases problems={watched} />
              </section>
            )}

            {/* asks Tautulli for its users, up to 5 s when it is slow: the rest of the page does not wait for that */}
            <Suspense><AccountsPanel /></Suspense>
          </div>

          <div>
            <section className="panel" id="apps" aria-labelledby="apps-h">
              <h2 id="apps-h">Connected apps</h2>
              <Suspense fallback={<p className="muted" role="status">Asking the apps…</p>}><AppDots slow={slow} /></Suspense>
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

            <Suspense><Disks slow={slow} /></Suspense>
          </div>

          <div className="full">
            <section id="doctarr" aria-labelledby="doctarr-h">
              <h2 id="doctarr-h">Doctarr runs</h2>
              {runs.length > 0 ? <details><summary>{count(runs.length, 'run')}</summary><Runs runs={runs} /></details> : <p className="muted">The Doctarr has not run yet.</p>}
            </section>

            {resolved.length > 0 && (
              <section aria-labelledby="resolved">
                <h2 id="resolved">Resolved Problems</h2>
                <details><summary>{resolved.length} resolved</summary><Resolved problems={resolved} /></details>
              </section>
            )}

            <SettingsLog />

            <section aria-labelledby="audit">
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

            <p className="in"><Link href="/admin/audiobooks">Audiobooks missing a cover or chapters</Link></p>
          </div>
        </div>
      </div>
    </main>
  )
}
