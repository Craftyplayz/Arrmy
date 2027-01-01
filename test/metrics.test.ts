import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { GET } from '../src/app/api/metrics/route.ts'
import { isPublicPath } from '../src/lib/auth/rules.ts'
import { db } from '../src/lib/db.ts'
import { METRIC_NAMES, metricsToken } from '../src/lib/metrics/index.ts'

const dir = mkdtempSync(join(tmpdir(), 'arrmy-'))
// nothing listens on port 1: every app reads as down
const nowhere = Object.fromEntries(['RADARR', 'SONARR', 'PROWLARR', 'BAZARR', 'SABNZBD', 'QBIT', 'GLUETUN', 'PLEX', 'ABS'].map((a) => [`${a}_URL`, 'http://127.0.0.1:1']))
Object.assign(process.env, { ARRMY_DB: join(dir, 'arrmy.db'), SESSION_SECRET: 's', ...nowhere })
after(() => {
  db().close()
  rmSync(dir, { recursive: true })
})

const scrape = (headers: Record<string, string> = {}) => GET(new Request('http://arrmy:3000/api/metrics', { headers }))

test('only Prometheus inside the stack gets in', async () => {
  assert.ok(isPublicPath('/api/metrics'))
  assert.equal((await scrape()).status, 401)
  assert.equal((await scrape({ authorization: 'Bearer nope' })).status, 401)
  assert.equal((await scrape({ authorization: `Bearer ${metricsToken()}`, 'cf-connecting-ip': '1.2.3.4' })).status, 404)
})

test('counts from the tables, and never a title, name or release', async () => {
  db().exec(`
    INSERT INTO requests (id, media_type, external_id, title, requested_by, requested_at, asked_at, available_at)
      VALUES (1, 'movie', 1, 'SecretTitle', 'mum', 0, 1000, 601000), (2, 'tv', 2, 'SecretShow', 'mum', 0, 0, NULL);
    INSERT INTO downloads (request_id, state, title, items, grabbed_at, reason)
      VALUES (2, 'dead', 'SecretRelease', '[]', 0, 'It could not be imported: SecretRelease.mkv'), (2, 'active', 'x', '[]', 0, NULL);
    UPDATE downloads SET size = 1000, progress = 0.25 WHERE state = 'active';
    INSERT INTO problems (id, kind, summary, detail, opened_at, status, resolution) VALUES
      (1, 'vpn', 's', '{}', 0, 'resolved', 'It works again'), (2, 'indexers', 's', '{}', 0, 'resolved', 'Marked as resolved');
    INSERT INTO doctarr_runs (problem_id, kind, model, started_at, ended_at, solved) VALUES (1, 'investigation', 'haiku', 0, 1, 1);
  `)
  const response = await scrape({ authorization: `Bearer ${metricsToken()}` })
  assert.equal(response.status, 200)
  const text = await response.text()
  for (const line of [
    'arrmy_requests{media_type="movie",status="available"} 1',
    'arrmy_requests{media_type="tv",status="downloading"} 1',
    'arrmy_request_to_available_seconds_bucket{media_type="movie",le="300"} 0',
    'arrmy_request_to_available_seconds_bucket{media_type="movie",le="900"} 1',
    'arrmy_request_to_available_seconds_sum{media_type="movie"} 600',
    'arrmy_downloads_ended{state="dead",reason="import_failed"} 1',
    'arrmy_downloads_bytes_left 750',
    'arrmy_problems_resolved{kind="vpn",by="doctarr"} 1',
    'arrmy_problems_resolved{kind="indexers",by="admin"} 1',
    'arrmy_doctarr_runs{kind="investigation",model="haiku",outcome="solved"} 1',
    'arrmy_app_up{app="radarr"} 0',
    'arrmy_vpn_forwarded_port 0',
  ]) assert.ok(text.split('\n').includes(line), line)
  assert.ok(!text.includes('arrmy_download_limit_bytes '), 'no limit is claimed while qBittorrent is down')
  assert.doesNotMatch(text, /Secret|mum/)
  for (const line of text.trim().split('\n')) if (!line.startsWith('#')) assert.ok(METRIC_NAMES.includes(line.split(/[{ ]/)[0]), line)
})

// From each exporter's source (exportarr collectors, martabal prometheus.go) and node_exporter's docs.
const EXPORTED = [
  'up',
  ...['global_download_speed_bytes', 'global_upload_speed_bytes', 'global_session_downloaded_bytes', 'torrent_states', 'transfer_connection_status'].map((n) => `qbittorrent_${n}`),
  'radarr_queue_total', 'radarr_movie_filesize_total', 'sonarr_queue_total', 'sonarr_series_filesize_bytes', 'lidarr_queue_total', 'lidarr_artists_filesize_bytes',
  ...['indexer_enabled_total', 'indexer_unavailable', 'system_health_issues', 'indexer_average_response_time_ms', 'indexer_queries_total', 'indexer_failed_queries_total', 'indexer_grabs_total'].map((n) => `prowlarr_${n}`),
  ...['filesystem_avail_bytes', 'filesystem_size_bytes', 'disk_read_bytes_total', 'disk_written_bytes_total', 'cpu_seconds_total', 'memory_MemAvailable_bytes', 'memory_MemTotal_bytes'].map((n) => `node_${n}`),
]

test('every metric a dashboard asks for exists', () => {
  const known = new Set([...EXPORTED, ...METRIC_NAMES])
  const folder = join(import.meta.dirname, '../monitoring/grafana/dashboards')
  const files = readdirSync(folder)
  assert.equal(files.length, 6)
  for (const file of files) {
    const { panels } = JSON.parse(readFileSync(join(folder, file), 'utf8'))
    assert.ok(panels.length >= 4 && panels.length <= 8, `${file}: ${panels.length} panels`)
    for (const panel of panels) for (const { expr, datasource } of panel.targets) {
      if (datasource.uid !== 'prometheus') continue
      // what is left after labels, ranges and groupings: names, and functions (followed by a bracket)
      const bare = expr.replace(/\{[^}]*\}|\[[^\]]*\]/g, '').replace(/\b(by|without) \([^)]*\)/g, '')
      const names = [...bare.matchAll(/\b[a-zA-Z_]\w*\b(?!\s*\()/g)].map((m) => m[0]).filter((n) => n !== 'or')
      assert.ok(names.length, `${file}: ${expr}`)
      for (const name of names) assert.ok(known.has(name), `${file}: ${name}`)
    }
  }
})
