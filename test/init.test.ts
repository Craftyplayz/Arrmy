import assert from 'node:assert/strict'
import { pbkdf2Sync } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { metricsToken } from '../src/lib/metrics/index.ts'
import { STORE } from '../src/lib/wiring/suwayomi.ts'
import { bazarrConfig, gluetunAuth, init, kapowarrDb, llConfig, qbitConf, sabIni, servarrConfig, SUWAYOMI_UID, suwayomiFirewall, tautulliConfig, writeNew } from '../scripts/init.mjs'

const keys = Object.fromEntries(
  ['RADARR_API_KEY', 'SONARR_API_KEY', 'LIDARR_API_KEY', 'PROWLARR_API_KEY', 'BAZARR_API_KEY', 'SABNZBD_API_KEY', 'GLUETUN_API_KEY', 'QBIT_PASSWORD', 'ADMIN_USERNAME', 'ADMIN_PASSWORD', 'SESSION_SECRET'].map((n) => [n, `${n}-value`]),
)
keys.LAZYLIBRARIAN_API_KEY = 'a'.repeat(32)
keys.MANGARR_API_KEY = 'MANGARR_API_KEY-value'
keys.SUWAYOMI_PASSWORD = 'b'.repeat(32)
keys.KAPOWARR_API_KEY = 'KAPOWARR_API_KEY-value'
keys.COMICVINE_API_KEY = 'COMICVINE_API_KEY-value'

test('qBittorrent: 2 MB/s cap, seeds forever, VPN only, a login from localhost too, correct password hash', () => {
  const conf = qbitConf('secret', Buffer.alloc(16, 1))
  const lines = conf.split('\n')
  for (const line of ['Session\\GlobalUPSpeedLimit=2048', 'Session\\GlobalMaxRatio=-1', 'Session\\GlobalMaxSeedingMinutes=-1', 'Session\\Interface=tun0', 'Session\\DefaultSavePath=/data/torrents', 'WebUI\\LocalHostAuth=true'])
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
})

test('Tautulli: the login is a hash its own check_hash accepts, never the password itself', () => {
  const conf = tautulliConfig('me', 'secret')
  const [, stored] = conf.match(/^http_username = "me"\nhttp_password = "(.+)"\nhttp_hashed_password = 1$/m)!
  // check_hash, as Tautulli does it: the salt stays text, the key length comes from the stored hash
  const check = (password: string) => {
    const [algorithm, fn, rounds, salt, key] = stored.split('$')
    const expected = Buffer.from(key, 'base64')
    return algorithm === 'PBKDF2' && pbkdf2Sync(password, salt, Number(rounds), expected.length, fn).equals(expected)
  }
  assert.match(stored, /^PBKDF2\$sha256\$600000\$[A-Za-z0-9+/]{22}==\$[A-Za-z0-9+/]{32}$/)
  assert.ok(check('secret'))
  assert.ok(!check('wrong'))
  assert.doesNotMatch(conf, /api_key/)
  assert.match(tautulliConfig('me', 'secret', 'k1'), /\[General\][^[]*api_enabled = 1\napi_key = "k1"/)
})

test('LazyLibrarian starts with a login, its key and the folders, and nothing that touches books already there', () => {
  const lines = llConfig(keys).split('\n')
  for (const line of [
    'api_enabled = 1', `api_key = ${keys.LAZYLIBRARIAN_API_KEY}`, 'http_user = ADMIN_USERNAME-value', 'http_pass = ADMIN_PASSWORD-value', 'ol_api = 1',
    'download_dir = /data/torrents/books', 'ebook_dir = /data/media/books', 'audio_dir = /data/media/audiobooks', 'qbittorrent_label = books',
    'ebook_dest_folder = $Author', 'ebook_dest_file = $Title', 'audiobook_dest_folder = $Author/{$SerName/}$Title', 'audiobook_dest_file = ',
    'destination_copy = 1', 'keep_seeding = 1', 'imp_rename = 0', 'imp_ebookopf = 0', 'imp_autoadd = ', 'del_secondary = 0', 'del_completed = 0', 'del_downloadfailed = 0',
  ]) assert.ok(lines.includes(line), line)
  assert.match(llConfig(keys), /abb_host = http:\/\/arrmy:3001\/abb\/[\w-]{43}\n/)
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
  assert.throws(() => init({ ...keys, LAZYLIBRARIAN_API_KEY: 'short' }, dirs), /32 characters/)
  assert.throws(() => init({ ...keys, SUWAYOMI_PASSWORD: 'has/a/slash/in/it/' }, dirs), /SUWAYOMI_PASSWORD/)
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
  assert.equal(readFileSync(join(dirs.config, 'lazylibrarian/config.ini'), 'utf8'), llConfig(keys))
  writeFileSync(join(dirs.config, 'lazylibrarian/config.ini'), 'mine')
  init(keys, dirs)
  assert.equal(readFileSync(ours('prometheus.yml'), 'utf8'), shipped)
  assert.equal(readFileSync(join(dirs.config, 'radarr/config.xml'), 'utf8'), 'mine')
  assert.equal(conf(), first)
  assert.equal(readFileSync(join(dirs.config, 'lazylibrarian/config.ini'), 'utf8'), 'mine')
  assert.ok(existsSync(join(dirs.data, 'media/tv')))
  assert.ok(existsSync(join(dirs.data, 'media/music')) && existsSync(join(dirs.data, 'torrents/music')))
  assert.equal(readFileSync(join(dirs.config, 'lidarr/config.xml'), 'utf8'), servarrConfig(keys.LIDARR_API_KEY!))
  for (const made of ['media/comics/manga', 'media/comics/comics', 'torrents/manga']) assert.ok(existsSync(join(dirs.data, made)), made)
  assert.ok(existsSync(join(dirs.data, 'torrents/kapowarr')))
  const comics = new DatabaseSync(join(dirs.config, 'kapowarr/Kapowarr.db'), { readOnly: true })
  const row = Object.fromEntries(comics.prepare('SELECT key, value FROM config').all().map((r) => [r.key, r.value])) as Record<string, any>
  comics.close()
  // as Kapowarr's own hash_credential does it
  const hash = (text: string) => pbkdf2Sync(text, row.auth_salt, 100_000, 32, 'sha256').toString('base64').replaceAll('+', '-').replaceAll('/', '_')
  assert.deepEqual([row.api_key, row.auth_username, row.auth_password], [keys.KAPOWARR_API_KEY, hash(keys.ADMIN_USERNAME!), hash(keys.ADMIN_PASSWORD!)])
  assert.equal(kapowarrDb(join(dirs.config, 'kapowarr/Kapowarr.db'), keys), false, 'a database that is there is left alone')
  assert.ok(existsSync(join(dirs.config, 'mangarr')) && existsSync(join(dirs.config, 'suwayomi')))
  assert.equal(readFileSync(join(dirs.config, 'gluetun/iptables/post-rules.txt'), 'utf8'), suwayomiFirewall)
  assert.ok(existsSync(join(dirs.data, 'uploads')), 'where Arrmy keeps the files the Admin uploads')
  assert.equal(existsSync(join(dirs.config, 'plex')), false)
  assert.equal(existsSync(join(dirs.config, 'audiobookshelf')), false)
  rmSync(root, { recursive: true })
})

test('init clears a lock that a cut-off fetch of LazyLibrarian\'s add-on left, and keeps what was fetched', () => {
  const root = mkdtempSync(join(tmpdir(), 'arrmy-'))
  const modcache = join(root, 'modcache')
  mkdirSync(modcache)
  for (const name of ['linuxserver.mods.universal-calibre.lock', 'linuxserver.mods.universal-calibre.tar.xz']) writeFileSync(join(modcache, name), '')
  init(keys, { data: join(root, 'data'), config: join(root, 'config'), modcache })
  assert.deepEqual(readdirSync(modcache), ['linuxserver.mods.universal-calibre.tar.xz'])
  rmSync(root, { recursive: true })
})

test('gluetun logs in to qBittorrent before it hands over the port, and says so when it cannot', () => {
  const compose = readFileSync(join(import.meta.dirname, '../docker-compose.yml'), 'utf8').replaceAll('\r', '')
  const service = /^  gluetun:\n(?:(?:    .*)?\n)*/m.exec(compose)![0]
  assert.match(service, /UP_COMMAND: \/bin\/sh -c 'eval "\$\$QBIT_SET_PORT"' sh \{\{PORT\}\} \{\{VPN_INTERFACE\}\}\n/)
  assert.match(service, /DOWN_COMMAND: \/bin\/sh -c 'eval "\$\$QBIT_SET_PORT"' sh 0 lo\n/)
  const script = /QBIT_SET_PORT: \|\n((?: {8}.*\n)+)/.exec(service)![1]!
  assert.ok(script.indexOf('/auth/login') > 0 && script.indexOf('/auth/login') < script.indexOf('/app/setPreferences'))
  assert.equal(script.match(/echo "FAILED.*>&2\n +code=1/g)!.length, 2)
  // gluetun logs its settings, so the commands must hold the variable's name and never the password
  assert.equal(service.match(/(?<!\$)\$\{QBIT_PASSWORD\}/g)!.length, 1)
  assert.ok(!script.replaceAll('$$', '').includes('$'), 'Compose must leave every $ to the shell')
})

test('the apps in gluetun\'s network start only behind its firewall, not after the VPN', () => {
  const compose = readFileSync(join(import.meta.dirname, '../docker-compose.yml'), 'utf8').replaceAll('\r', '')
  const block = (name: string) => new RegExp(`^  ${name}:\\n(?:(?:    .*)?\\n)*`, 'm').exec(compose)![0]
  const lock = block('vpn-lock')
  for (const part of ['network_mode: service:gluetun', 'cap_drop: [ALL]', "iptables-nft -S OUTPUT; iptables-legacy -S OUTPUT; } 2>/dev/null | grep -qx -- '-P OUTPUT DROP' &&", "ip6tables-nft -S OUTPUT; ip6tables-legacy -S OUTPUT; } 2>/dev/null | grep -qx -- '-P OUTPUT DROP'"]) assert.ok(lock.includes(part), part)
  assert.match(block('qbittorrent'), /depends_on: &after-vpn-lock\n(?: {6}.*\n)* {6}vpn-lock:\n {8}condition: service_healthy\n/)
  // every app in there waits for it, and none for the VPN itself
  const inside = compose.split(/^  (?=[\w-]+:\n)/m).filter((service) => service.includes('network_mode: service:gluetun') && !service.startsWith('vpn-lock:'))
  assert.deepEqual(inside.map((service) => service.slice(0, service.indexOf(':'))), ['qbittorrent', 'flaresolverr', 'mangarr', 'suwayomi'])
  for (const service of inside) assert.match(service, /depends_on: [&*]after-vpn-lock\n/)
  assert.equal(compose.match(/condition: service_healthy/g)!.length, 1)
})

test('Suwayomi, which runs other people\'s code, is locked in', () => {
  const compose = readFileSync(join(import.meta.dirname, '../docker-compose.yml'), 'utf8').replaceAll('\r', '')
  const service = /^  suwayomi:\n(?:(?:    .*)?\n)*/m.exec(compose)![0]
  for (const part of [`user: "${SUWAYOMI_UID}:${SUWAYOMI_UID}"`, 'network_mode: service:gluetun', 'cap_drop: [ALL]', 'no-new-privileges:true', 'read_only: true', 'mem_limit:', 'pids_limit:', 'BIND_IP: 127.0.0.1', 'WEB_UI_ENABLED: "false"', 'AUTH_MODE: basic_auth', 'FLARESOLVERR_ENABLED: "false"', `EXTENSION_STORES: '["${STORE}"]'`]) assert.ok(service.includes(part), part)
  assert.match(service, /image: \S+:v[\d.]+\n/)
  assert.doesNotMatch(service, /ports:|DATA_DIR/)
  assert.deepEqual(service.match(/\$\{CONFIG_DIR.*/g), ['${CONFIG_DIR:?}/suwayomi:/home/suwayomi/.local/share/Tachidesk'])
  assert.deepEqual(service.match(/\$\{\w*(KEY|TOKEN|PASS|SECRET|USER)\w*/g), ['${SUWAYOMI_PASSWORD'], 'no secret but its own')
  // nothing else may run as its user, or the firewall would lock that in too
  assert.equal(compose.match(/user: "4567/g)!.length, 1)

  // each rule goes on top of the ones before it, so the drops come first and nothing is let through but these
  const rules = suwayomiFirewall.split('\n').filter((line) => /^ip6?tables /.test(line))
  assert.ok(rules.every((rule) => / -I OUTPUT -m owner --uid-owner 4567 /.test(rule)))
  assert.deepEqual(rules.map((rule) => rule.replace(/^.*?--uid-owner 4567 /, '') + (rule.startsWith('ip6') ? ' (v6)' : '')), [
    '! -o tun0 -j DROP (v6)', '! -o tun0 -j DROP',
    '-o lo -d 127.0.0.1 -p tcp --dport 53 -j ACCEPT', '-o lo -d 127.0.0.1 -p udp --dport 53 -j ACCEPT',
    '-o lo -p tcp --sport 4567 -m conntrack --ctstate ESTABLISHED -j ACCEPT',
  ])
})
