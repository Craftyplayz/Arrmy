import assert from 'node:assert/strict'
import { pbkdf2Sync } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { metricsToken } from '../src/lib/metrics/index.ts'
import { bazarrConfig, gluetunAuth, init, qbitConf, sabIni, servarrConfig, tautulliConfig, writeNew } from '../scripts/init.mjs'

const keys = Object.fromEntries(
  ['RADARR_API_KEY', 'SONARR_API_KEY', 'PROWLARR_API_KEY', 'BAZARR_API_KEY', 'SABNZBD_API_KEY', 'GLUETUN_API_KEY', 'QBIT_PASSWORD', 'ADMIN_USERNAME', 'ADMIN_PASSWORD', 'SESSION_SECRET'].map((n) => [n, `${n}-value`]),
)

test('qBittorrent: 2 MB/s cap, seeds forever, VPN only, correct password hash', () => {
  const conf = qbitConf('secret', Buffer.alloc(16, 1))
  const lines = conf.split('\n')
  for (const line of ['Session\\GlobalUPSpeedLimit=2048', 'Session\\GlobalMaxRatio=-1', 'Session\\GlobalMaxSeedingMinutes=-1', 'Session\\Interface=tun0', 'Session\\DefaultSavePath=/data/torrents'])
    assert.ok(lines.includes(line), line)
  const [, salt, hash] = conf.match(/^WebUI\\Password_PBKDF2="@ByteArray\((.+):(.+)\)"$/m)!
  assert.equal(Buffer.from(salt, 'base64').length, 16)
  assert.equal(hash, pbkdf2Sync('secret', Buffer.from(salt, 'base64'), 100000, 64, 'sha512').toString('base64'))
})

test('the other apps get their key and require a login', () => {
  assert.match(servarrConfig('k<1'), /<ApiKey>k&lt;1<\/ApiKey>[\s\S]*Forms[\s\S]*<AuthenticationRequired>Enabled</)
  assert.match(sabIni('k1'), /api_key = k1\n[\s\S]*complete_dir = \/data\/usenet\/complete/)
  assert.match(bazarrConfig('k1'), /type: form\n {2}apikey: "k1"/)
  assert.match(gluetunAuth('k1'), /apikey = "k1"/)
  assert.match(tautulliConfig('me', 'pw'), /http_username = "me"\nhttp_password = "pw"/)
})

test('an existing file is never rewritten', () => {
  const dir = mkdtempSync(join(tmpdir(), 'arrmy-'))
  const file = join(dir, 'config.xml')
  writeFileSync(file, 'mine')
  assert.equal(writeNew(file, 'new'), false)
  assert.equal(readFileSync(file, 'utf8'), 'mine')
  rmSync(dir, { recursive: true })
})

test('init: a missing secret writes nothing; a second run rewrites only the monitoring files; Plex and Audiobookshelf stay untouched', () => {
  const root = mkdtempSync(join(tmpdir(), 'arrmy-'))
  const dirs = { data: join(root, 'data'), config: join(root, 'config') }
  assert.throws(() => init({ ...keys, SONARR_API_KEY: '' }, dirs), /SONARR_API_KEY/)
  assert.throws(() => init({ ...keys, ADMIN_PASSWORD: 'a"\n[PMS]' }, dirs), /double quote/)
  assert.equal(existsSync(dirs.config), false)
  init(keys, dirs)
  const conf = () => readFileSync(join(dirs.config, 'qbittorrent/qBittorrent/qBittorrent.conf'), 'utf8')
  const first = conf()
  const ours = (name: string) => join(dirs.config, 'monitoring', name)
  const shipped = readFileSync(ours('prometheus.yml'), 'utf8')
  assert.equal(shipped, readFileSync(join(import.meta.dirname, '../monitoring/prometheus.yml'), 'utf8'))
  process.env.SESSION_SECRET = keys.SESSION_SECRET
  assert.equal(readFileSync(ours('metrics-token'), 'utf8'), metricsToken())
  for (const name of ['grafana/dashboards/disk.json', 'grafana/provisioning/datasources/arrmy.yml', 'data/loki', 'disk-probe']) assert.ok(existsSync(ours(name)), name)
  writeFileSync(ours('prometheus.yml'), 'old')
  writeFileSync(join(dirs.config, 'radarr/config.xml'), 'mine')
  init(keys, dirs)
  assert.equal(readFileSync(ours('prometheus.yml'), 'utf8'), shipped)
  assert.equal(readFileSync(join(dirs.config, 'radarr/config.xml'), 'utf8'), 'mine')
  assert.equal(conf(), first)
  assert.ok(existsSync(join(dirs.data, 'media/tv')))
  assert.equal(existsSync(join(dirs.config, 'plex')), false)
  assert.equal(existsSync(join(dirs.config, 'audiobookshelf')), false)
  rmSync(root, { recursive: true })
})
