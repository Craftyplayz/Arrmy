// One-shot, run on every stack start: makes the missing folders and writes each app's first-run settings.
// For the apps it only ever adds: nothing that exists is rewritten, moved, deleted or re-owned.
// The monitoring settings (CONFIG_DIR/monitoring, outside data/) are Arrmy's own and are rewritten on every run.
import { createHmac, pbkdf2Sync, randomBytes } from 'node:crypto'
import { chmodSync, chownSync, closeSync, cpSync, existsSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { llSettings } from './lazylibrarian.mjs'

const xml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// Radarr, Sonarr, Lidarr and Prowlarr. The Wiring sets the username and password through the API.
export const servarrConfig = (apiKey) => `<Config>
  <ApiKey>${xml(apiKey)}</ApiKey>
  <AuthenticationMethod>Forms</AuthenticationMethod>
  <AuthenticationRequired>Enabled</AuthenticationRequired>
</Config>
`

// qBittorrent's own format: PBKDF2-HMAC-SHA512, 100000 rounds, 16-byte salt, 64-byte key.
export function qbitPasswordHash(password, salt = randomBytes(16)) {
  return `@ByteArray(${salt.toString('base64')}:${pbkdf2Sync(password, salt, 100000, 64, 'sha512').toString('base64')})`
}

// GlobalUPSpeedLimit is in KiB/s. 2048 protects everyone else on the network: never raise it.
// LocalHostAuth=true: every app in gluetun's network, and its proxy, counts as localhost. The Wiring keeps it so.
export const qbitConf = (password, salt) => `[BitTorrent]
Session\\DefaultSavePath=/data/torrents
Session\\GlobalUPSpeedLimit=2048
Session\\GlobalMaxRatio=-1
Session\\GlobalMaxSeedingMinutes=-1
Session\\GlobalMaxInactiveSeedingMinutes=-1
Session\\QueueingSystemEnabled=false
Session\\Interface=tun0
Session\\InterfaceName=tun0

[LegalNotice]
Accepted=true

[Network]
PortForwardingEnabled=false

[Preferences]
WebUI\\Address=*
WebUI\\ServerDomains=*
WebUI\\HostHeaderValidation=false
WebUI\\Port=8080
WebUI\\LocalHostAuth=true
WebUI\\Username=admin
WebUI\\Password_PBKDF2="${qbitPasswordHash(password, salt)}"
`

// host_whitelist: SABnzbd refuses a hostname it doesn't know, and the other apps call it "sabnzbd".
// inet_exposure 4: the web interface may be reached from outside, with the login the Wiring sets; its API cannot set this.
export const sabIni = (apiKey) => `__version__ = 19
__encoding__ = utf-8
[misc]
api_key = ${apiKey}
host_whitelist = sabnzbd,
inet_exposure = 4
download_dir = /data/usenet/incomplete
complete_dir = /data/usenet/complete
`

// Tautulli's own format (lib/hashing_passwords.py): PBKDF2-HMAC-SHA256, 600000 rounds, 24-byte key; the salt is used as its base64 text, not decoded.
export function tautulliPasswordHash(password, salt = randomBytes(16).toString('base64')) {
  return `PBKDF2$sha256$600000$${salt}$${pbkdf2Sync(password, salt, 600000, 24, 'sha256').toString('base64')}`
}

// Login required from the first start, with the hash already made: Tautulli checks the login against it. Its own wizard then asks for the Plex sign-in.
export const tautulliConfig = (username, password, apiKey) => `[General]
http_username = "${username}"
http_password = "${tautulliPasswordHash(password)}"
http_hashed_password = 1
${apiKey ? `api_enabled = 1\napi_key = "${apiKey}"\n` : ''}
[PMS]
pms_ip = plex
pms_port = 32400
`

// LazyLibrarian: login and API key from the first start (neither can be set through its API), then what the Wiring keeps.
// The password is stored as typed: that is what LazyLibrarian compares.
export const llConfig = (environment) => {
  const settings = llSettings(environment.QBIT_PASSWORD, environment.SESSION_SECRET)
  const sections = {
    ...settings,
    General: { ...settings.General, setup_wizard_done: '1' },
    API: { api_enabled: '1', api_key: environment.LAZYLIBRARIAN_API_KEY, ...settings.API },
    WebServer: { http_user: environment.ADMIN_USERNAME, http_pass: environment.ADMIN_PASSWORD },
    Telemetry: { telemetry_enable: '0' },
  }
  return Object.entries(sections).map(([name, values]) => `[${name}]\n${Object.entries(values).map(([k, v]) => `${k} = ${v}\n`).join('')}`).join('\n')
}

// Login required; the Wiring sets the username and password (together) through the API.
export const bazarrConfig = (apiKey) => `---
auth:
  type: form
  apikey: ${JSON.stringify(apiKey)}
`

// gluetun rejects route names it doesn't know, so only ones it has had since 3.40.
export const gluetunAuth = (apiKey) => `[[roles]]
name = "arrmy"
auth = "apikey"
apikey = ${JSON.stringify(apiKey)}
routes = [
  "GET /v1/vpn/status",
  "PUT /v1/vpn/status",
  "GET /v1/vpn/settings",
  "PUT /v1/vpn/settings",
  "GET /v1/openvpn/status",
  "PUT /v1/openvpn/status",
  "GET /v1/openvpn/portforwarded",
  "GET /v1/publicip/ip",
]
`

/** Suwayomi's own user, which nothing else runs as: the firewall below tells its traffic from its neighbours' by it. */
export const SUWAYOMI_UID = 4567

// gluetun runs these after its own rules. Suwayomi runs other people's code beside qBittorrent, which can write to all of
// /data. So it may go out through the VPN, ask gluetun's DNS and answer on its own port, and
// nothing else: no neighbour, no other container, nothing on the home network. Each -I goes on top, so read from the bottom up.
// Answers count only from its own port, or it could take a restarting neighbour's port and be sent that one's password.
// gluetun does not start when a rule fails.
const suwayomiRule = (rule) => `-I OUTPUT -m owner --uid-owner ${SUWAYOMI_UID} ${rule}`
export const suwayomiFirewall = `# Written by Arrmy's init on every start
ip6tables ${suwayomiRule('! -o tun0 -j DROP')}
iptables ${suwayomiRule('! -o tun0 -j DROP')}
iptables ${suwayomiRule('-o lo -d 127.0.0.1 -p tcp --dport 53 -j ACCEPT')}
iptables ${suwayomiRule('-o lo -d 127.0.0.1 -p udp --dport 53 -j ACCEPT')}
iptables ${suwayomiRule('-o lo -p tcp --sport 4567 -m conntrack --ctstate ESTABLISHED -j ACCEPT')}
`

// Kapowarr keeps its settings in SQLite, cannot be given an API key through its API, and starts with no login. So its database
// is made here with only those rows; it adds everything else. A database that is there already skips Kapowarr's first-run
// step (adding GetComics), which the Wiring does instead. Its hash: PBKDF2-HMAC-SHA256, 100000 rounds, padded base64url.
export function kapowarrDb(path, environment, salt = randomBytes(32)) {
  if (existsSync(path)) return false
  const hash = (text) => pbkdf2Sync(text, salt, 100000, 32, 'sha256').toString('base64').replaceAll('+', '-').replaceAll('/', '_')
  const rows = { api_key: environment.KAPOWARR_API_KEY, auth_salt: salt, auth_username: hash(environment.ADMIN_USERNAME), auth_password: hash(environment.ADMIN_PASSWORD) }
  const part = `${path}.part` // renamed when whole: half a database would be kept forever
  rmSync(part, { force: true })
  const db = new DatabaseSync(part)
  try {
    db.exec('CREATE TABLE config(key VARCHAR(100) PRIMARY KEY, value BLOB)')
    const insert = db.prepare('INSERT INTO config VALUES (?, ?)')
    for (const row of Object.entries(rows)) insert.run(...row)
  } finally {
    db.close()
  }
  chmodSync(part, 0o600)
  renameSync(part, path)
  return true
}

/** Writes the file only if it isn't there; returns whether it did. */
export function writeNew(path, content) {
  let fd
  try {
    fd = openSync(path, 'wx', 0o600)
  } catch (error) {
    if (error.code === 'EEXIST') return false
    throw error
  }
  try {
    writeFileSync(fd, content)
  } catch (error) {
    unlinkSync(path) // half a file would be kept forever
    throw error
  } finally {
    closeSync(fd)
  }
  return true
}

/**
 * Arrmy's own monitoring settings, overwritten each run (in place: containers mount single files), and the folders their
 * data goes in, owned by the user each image runs as.
 * shortcut: a file dropped from monitoring/ stays on the box; delete it by hand.
 */
function monitoring(environment, config) {
  const root = join(config, 'monitoring')
  for (const dir of ['disk-probe', 'data']) ensureDir(join(root, dir), 0, 0)
  for (const [name, uid, gid] of [['prometheus', 65534, 65534], ['loki', 10001, 10001], ['grafana', 472, 0], ['alloy', 0, 0]]) ensureDir(join(root, 'data', name), uid, gid)
  cpSync(join(import.meta.dirname, '..', 'monitoring'), root, { recursive: true })
  // Grafana runs in the root group, and a folder with access rules of its own (seen on the Admin's server) can refuse
  // that group while letting everyone else in. As the owner it always gets in.
  const grafana = join(root, 'grafana')
  for (const name of ['', ...readdirSync(grafana, { recursive: true })]) chownSync(join(grafana, name), 472, 0)
  const token = join(root, 'metrics-token') // src/lib/metrics makes the same one
  writeFileSync(token, createHmac('sha256', environment.SESSION_SECRET).update('metrics').digest('base64url'))
  chownSync(token, 65534, 65534) // Prometheus' user
  chmodSync(token, 0o600)
}

/** Creates the folder and any missing parents, owning only what it created. */
export function ensureDir(path, uid, gid) {
  if (existsSync(path)) return
  ensureDir(dirname(path), uid, gid)
  mkdirSync(path)
  chownSync(path, uid, gid)
  console.log(`created ${path}`)
}

export function init(environment, { data = '/data', config = '/config', modcache = '/modcache' } = {}) {
  const need = ['RADARR_API_KEY', 'SONARR_API_KEY', 'LIDARR_API_KEY', 'PROWLARR_API_KEY', 'BAZARR_API_KEY', 'SABNZBD_API_KEY', 'GLUETUN_API_KEY', 'LAZYLIBRARIAN_API_KEY', 'MANGARR_API_KEY', 'SUWAYOMI_PASSWORD', 'KAPOWARR_API_KEY', 'COMICVINE_API_KEY', 'QBIT_PASSWORD', 'ADMIN_USERNAME', 'ADMIN_PASSWORD', 'SESSION_SECRET']
  const missing = need.filter((name) => !environment[name])
  // an empty key written now would never be fixed, so write nothing at all
  if (missing.length) throw new Error(`Set these stack variables: ${missing.join(', ')}`)
  // they go into Tautulli's (between quotes) and LazyLibrarian's config.ini: a quote or a line break would write other settings
  if (/["\r\n]/.test(environment.ADMIN_USERNAME + environment.ADMIN_PASSWORD)) throw new Error('ADMIN_USERNAME and ADMIN_PASSWORD cannot hold a double quote or a line break')
  if (/["\r\n]/.test(environment.TAUTULLI_API_KEY ?? '')) throw new Error('TAUTULLI_API_KEY cannot hold a double quote or a line break')
  // it refuses any other length
  if (environment.LAZYLIBRARIAN_API_KEY.length !== 32) throw new Error('LAZYLIBRARIAN_API_KEY must be 32 characters: openssl rand -hex 16')
  // its image writes it into a config file with sed
  if (!/^[A-Za-z0-9]{16,}$/.test(environment.SUWAYOMI_PASSWORD)) throw new Error('SUWAYOMI_PASSWORD must be at least 16 letters and digits: openssl rand -hex 16')
  const uid = Number(environment.PUID || 1000)
  const gid = Number(environment.PGID || 1000)

  for (const dir of ['torrents/movies', 'torrents/tv', 'torrents/books', 'torrents/music', 'torrents/manga', 'torrents/kapowarr', 'usenet', 'media/movies', 'media/tv', 'media/music', 'media/books', 'media/audiobooks', 'media/comics/manga', 'media/comics/comics', 'media/podcasts', 'uploads']) ensureDir(join(data, dir), uid, gid)
  // never plex or audiobookshelf: their data is kept as it is
  for (const app of ['arrmy', 'gluetun', 'qbittorrent', 'prowlarr', 'radarr', 'sonarr', 'lidarr', 'bazarr', 'sabnzbd', 'tautulli', 'lazylibrarian', 'kavita', 'mangarr', 'kapowarr']) ensureDir(join(config, app), uid, gid)

  ensureDir(join(config, 'suwayomi'), SUWAYOMI_UID, SUWAYOMI_UID)
  // rewritten on every run: it is Arrmy's own, and gluetun reads it when it starts
  ensureDir(join(config, 'gluetun/iptables'), 0, 0)
  writeFileSync(join(config, 'gluetun/iptables/post-rules.txt'), suwayomiFirewall)

  const files = {
    'radarr/config.xml': servarrConfig(environment.RADARR_API_KEY),
    'sonarr/config.xml': servarrConfig(environment.SONARR_API_KEY),
    'lidarr/config.xml': servarrConfig(environment.LIDARR_API_KEY),
    'prowlarr/config.xml': servarrConfig(environment.PROWLARR_API_KEY),
    'qbittorrent/qBittorrent/qBittorrent.conf': () => qbitConf(environment.QBIT_PASSWORD),
    'sabnzbd/sabnzbd.ini': sabIni(environment.SABNZBD_API_KEY),
    'bazarr/config/config.yaml': bazarrConfig(environment.BAZARR_API_KEY),
    'tautulli/config.ini': () => tautulliConfig(environment.ADMIN_USERNAME, environment.ADMIN_PASSWORD, environment.TAUTULLI_API_KEY),
    'lazylibrarian/config.ini': llConfig(environment),
    'gluetun/auth/config.toml': gluetunAuth(environment.GLUETUN_API_KEY),
  }
  for (const [name, content] of Object.entries(files)) {
    const path = join(config, name)
    ensureDir(dirname(path), uid, gid)
    // the password hashes are slow on purpose: not made for a file that is there already
    if (existsSync(path) || !writeNew(path, typeof content === 'function' ? content() : content)) continue
    chownSync(path, uid, gid)
    console.log(`wrote ${path}`)
  }
  const comics = join(config, 'kapowarr/Kapowarr.db')
  if (kapowarrDb(comics, environment)) {
    chownSync(comics, uid, gid)
    console.log(`wrote ${comics}`)
  }
  monitoring(environment, config)
  // LazyLibrarian locks its add-on while fetching it. Stopped mid-way, the lock stays, and its next start waits 75 s for
  // nobody and then runs without Calibre. Nothing else fetches there, so a lock at this point is always a dead one.
  if (existsSync(modcache)) for (const name of readdirSync(modcache)) if (name.endsWith('.lock')) rmSync(join(modcache, name))
}

if (import.meta.main) init(process.env)
