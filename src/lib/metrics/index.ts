// What /api/metrics says, in Prometheus' text format. Counts only: never a title, a username or a release name.
import { createHmac } from 'node:crypto'
import { body, http } from '../apps/http.ts'
import { qbit } from '../apps/qbit.ts'
import { db } from '../db.ts'
import { doctarrBudget } from '../doctarr/store.ts'
import { env } from '../env.ts'
import { appsStatus, wiringStatus } from '../wiring/status.ts'

/** Prometheus' bearer token. scripts/init.mjs writes the same one where Prometheus reads it. */
export function metricsToken(): string {
  if (!env.SESSION_SECRET) throw new Error('SESSION_SECRET is not set')
  return createHmac('sha256', env.SESSION_SECRET).update('metrics').digest('base64url')
}

const MEDIA = ['movie', 'tv', 'audiobook', 'ebook', 'podcast', 'music', 'manga', 'comic']
export const BUCKETS = [300, 900, 1800, 3600, 7200, 21_600, 43_200, 86_400, 259_200, 604_800]

const METRICS = {
  arrmy_requests: ['gauge', 'Requests by status and media type'],
  arrmy_request_to_available_seconds: ['histogram', 'From asking to Available, over the Requests that exist'],
  arrmy_downloads_ended: ['gauge', 'Downloads that were dropped, by state and reason'],
  arrmy_downloads_bytes_left: ['gauge', 'What the downloads under way still have to fetch'],
  arrmy_download_limit_bytes: ['gauge', 'The download speed limit set in qBittorrent per second, 0 when there is none'],
  arrmy_problems: ['gauge', 'Problems ever opened, by kind and status'],
  arrmy_problems_resolved: ['gauge', 'Resolved Problems, by kind and by who resolved them'],
  arrmy_doctarr_runs: ['gauge', 'Doctarr runs by kind, model and outcome'],
  arrmy_doctarr_investigations_today: ['gauge', 'Investigations started in the last 24 hours'],
  arrmy_doctarr_investigations_daily_limit: ['gauge', 'The daily budget of investigations'],
  arrmy_app_up: ['gauge', 'Whether a connected app answers'],
  arrmy_vpn_up: ['gauge', 'Whether the VPN is running'],
  arrmy_vpn_forwarded_port: ['gauge', 'The forwarded port, 0 when there is none'],
  arrmy_vpn_public_ip: ['gauge', 'Whether the VPN has a public address'],
  arrmy_wiring_step_ok: ['gauge', 'Whether a Wiring step succeeded last time'],
} as const

/** Every series name the route can export. */
export const METRIC_NAMES = Object.entries(METRICS).flatMap(([name, [type]]) =>
  type === 'histogram' ? [`${name}_bucket`, `${name}_sum`, `${name}_count`] : [name])

// Reasons are free text (an import error names files), so only these words leave.
const REASON = `CASE
  WHEN reason LIKE 'It never started%' THEN 'never_started'
  WHEN reason LIKE 'It stopped at%' THEN 'stopped'
  WHEN reason = 'The app reports that it failed' THEN 'failed_in_app'
  WHEN reason = 'It was removed outside Arrmy' THEN 'removed_outside'
  WHEN reason LIKE 'It could not be imported%' THEN 'import_failed'
  WHEN forced THEN 'replaced_by_choice'
  WHEN state = 'refused' THEN 'grab_refused'
  ELSE 'other' END`

type Row = { n: number; [label: string]: string | number }
const rows = (sql: string) => db().prepare(sql).all() as Row[]

async function vpnValue(path: string, key: string): Promise<unknown> {
  try {
    const response = await http('gluetun', `${env.GLUETUN_URL}${path}`, { headers: { 'X-API-Key': env.GLUETUN_API_KEY ?? '' } }, 5000)
    return (await body<Record<string, unknown>>(response))?.[key]
  } catch {
    return undefined // gluetun down reads as no port and no address
  }
}

export async function metricsText(): Promise<string> {
  const [apps, port, ip, transfer] = await Promise.all([appsStatus(), vpnValue('/v1/openvpn/portforwarded', 'port'), vpnValue('/v1/publicip/ip', 'public_ip'),
    qbit.get<{ dl_rate_limit?: number }>('/transfer/info', undefined, 5000).catch(() => undefined)])
  const out: string[] = []
  const line = (name: string, labels: Record<string, string | number>, value: number) => {
    const inner = Object.entries(labels).map(([k, v]) => `${k}="${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`).join(',')
    out.push(`${name}${inner && `{${inner}}`} ${value}`)
  }
  const head = (name: keyof typeof METRICS) => out.push(`# HELP ${name} ${METRICS[name][1]}`, `# TYPE ${name} ${METRICS[name][0]}`)
  const family = (name: keyof typeof METRICS, series: Row[]) => {
    head(name)
    for (const { n, ...labels } of series) line(name, labels, n)
  }
  const single = (name: keyof typeof METRICS, value: number) => {
    head(name)
    line(name, {}, value)
  }

  const requests = rows(`SELECT media_type, CASE WHEN available_at IS NOT NULL THEN 'available'
      WHEN EXISTS (SELECT 1 FROM downloads d WHERE d.request_id = r.id AND d.state = 'active')
        OR json_extract(r.manga, '$.downloading') OR json_extract(r.comic, '$.downloading') THEN 'downloading'
      ELSE 'requested' END AS status, count(*) AS n FROM requests r GROUP BY 1, 2`)
  family('arrmy_requests', MEDIA.flatMap((media_type) => ['requested', 'downloading', 'available'].map((status) =>
    ({ media_type, status, n: requests.find((r) => r.media_type === media_type && r.status === status)?.n ?? 0 }))))

  head('arrmy_request_to_available_seconds')
  const times = Map.groupBy(rows('SELECT media_type, (available_at - asked_at) / 1000.0 AS n FROM requests WHERE available_at IS NOT NULL'), (t) => t.media_type)
  for (const media_type of MEDIA) {
    const seconds = (times.get(media_type) ?? []).map((t) => Math.max(0, t.n))
    for (const le of BUCKETS) line('arrmy_request_to_available_seconds_bucket', { media_type, le: String(le) }, seconds.filter((s) => s <= le).length)
    line('arrmy_request_to_available_seconds_bucket', { media_type, le: '+Inf' }, seconds.length)
    line('arrmy_request_to_available_seconds_sum', { media_type }, seconds.reduce((a, b) => a + b, 0))
    line('arrmy_request_to_available_seconds_count', { media_type }, seconds.length)
  }

  family('arrmy_downloads_ended', rows(`SELECT state, ${REASON} AS reason, count(*) AS n FROM downloads WHERE state IN ('dead', 'refused') GROUP BY 1, 2`))
  single('arrmy_downloads_bytes_left', Math.round(rows("SELECT coalesce(sum(size * (1 - progress)), 0) AS n FROM downloads WHERE state = 'active'")[0]!.n))
  // left out while qBittorrent does not answer: a 0 would read as no limit
  if (typeof transfer?.dl_rate_limit === 'number') single('arrmy_download_limit_bytes', transfer.dl_rate_limit)
  family('arrmy_problems', rows('SELECT kind, status, count(*) AS n FROM problems GROUP BY 1, 2'))
  // the Admin's own words first; then a Doctarr run Arrmy judged to have worked; anything else went away by itself
  family('arrmy_problems_resolved', rows(`SELECT kind, CASE
      WHEN resolution IN ('Marked as resolved', 'The Request was removed') THEN 'admin'
      WHEN EXISTS (SELECT 1 FROM doctarr_runs r WHERE r.problem_id = p.id AND r.solved = 1) THEN 'doctarr'
      ELSE 'itself' END AS "by", count(*) AS n FROM problems p WHERE status = 'resolved' GROUP BY 1, 2`))
  family('arrmy_doctarr_runs', rows(`SELECT kind, model, CASE WHEN ended_at IS NULL THEN 'running' WHEN error IS NOT NULL THEN 'failed'
      WHEN solved = 1 THEN 'solved' WHEN solved = 0 THEN 'unsolved' ELSE 'unchecked' END AS outcome, count(*) AS n FROM doctarr_runs GROUP BY 1, 2, 3`))
  const budget = doctarrBudget()
  single('arrmy_doctarr_investigations_today', budget.today)
  single('arrmy_doctarr_investigations_daily_limit', budget.dailyLimit)

  family('arrmy_app_up', apps.map(({ app, up }) => ({ app, n: Number(up) })))
  single('arrmy_vpn_up', Number(apps.find((a) => a.app === 'gluetun')?.up ?? false))
  single('arrmy_vpn_forwarded_port', Number(port) || 0)
  single('arrmy_vpn_public_ip', Number(!!ip))
  family('arrmy_wiring_step_ok', wiringStatus().map(({ step, ok }) => ({ step, n: Number(ok) })))
  return out.join('\n') + '\n'
}
