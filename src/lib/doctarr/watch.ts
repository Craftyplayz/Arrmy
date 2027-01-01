// Looks at the stack once a minute and opens or resolves its Problems. Requests open their own.
import { arr } from '../apps/arr.ts'
import { qbit } from '../apps/qbit.ts'
import { listProblems, openProblem, resolveProblem } from '../problems.ts'
import { appsStatus } from '../wiring/status.ts'
import { backupObservation, debounce, diskObservation, indexersObservation, sameProblem, serviceObservations, vpnObservation, type IndexerStatus, type Observation } from './rules.ts'
import { disks, doctarr } from './run.ts'
import { addDiskSamples } from './store.ts'

const REPORT_MAX_AGE = 3 * 60_000
const counts = new Map<string, number>()

/** Opens and resolves; exported for the tests. */
export function apply(observations: Observation[], seen = counts) {
  const open = new Map(listProblems().filter((p) => p.requestId === null).map((p) => [p.kind, p]))
  for (const o of observations) {
    const what = debounce(seen, o, open.has(o.kind))
    if (what === 'open') openProblem(o.kind, o.summary, o.detail ?? null)
    if (what === 'resolve') resolveProblem(open.get(o.kind)!.id, 'It works again')
  }
}

export async function look() {
  const now = Date.now()
  const report = doctarr.report && now - doctarr.report.at < REPORT_MAX_AGE ? doctarr.report : undefined
  if (report?.updating) return // apps go down and come back on purpose; an update that fails is reported by itself
  const [apps, connection, indexers, statuses, disk] = await Promise.all([
    appsStatus(),
    Promise.all([qbit.get<{ connection_status: string }>('/transfer/info', undefined, 5000), qbit.get<{ listen_port: number }>('/app/preferences', undefined, 5000)])
      .then(([a, b]) => ({ connection_status: a.connection_status, listen_port: b.listen_port })).catch(() => null),
    arr('prowlarr', 5000).get<{ id: number; name: string; enable: boolean }[]>('/indexer').catch(() => null),
    arr('prowlarr', 5000).get<IndexerStatus[]>('/indexerstatus').catch(() => null),
    disks(),
  ])
  addDiskSamples(disk, now)
  const open = listProblems()
  const vpn = vpnObservation(connection)
  const services = serviceObservations(apps, report?.containers ?? null)
  // without the VPN every indexer fails too: one cause, one Problem
  const vpnWorks = vpn.bad === false && !services.find((s) => s.kind === 'app:gluetun')?.bad
  apply([
    ...sameProblem(services, open), vpn,
    ...(vpnWorks && statuses ? [indexersObservation(indexers, statuses, now)] : []),
    backupObservation(report && report.backup, now),
    ...disk.map((d) => diskObservation(d, open.some((p) => p.kind === `disk:${d.name}`))),
  ])
}
