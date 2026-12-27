// One-shot setup the Stack needs before qBittorrent and Arrmy start (the `init` service, run as root):
// the TRaSH /data folders, Arrmy's config folder, qBittorrent's login, and LazyLibrarian's, Tautulli's and SABnzbd's settings, and the folders autobrr and Tdarr keep theirs in,
// and The Doctarr's key to gluetun's control server. Safe to re-run; never overwrites a file the user may have changed.
import { createHmac, pbkdf2Sync, randomBytes } from 'node:crypto'
import { chownSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const [data = '/data', config = '/config'] = process.argv.slice(2)
const { PUID, PGID, QBIT_PASSWORD, SESSION_SECRET } = process.env
if (!PUID || !PGID || !QBIT_PASSWORD || !SESSION_SECRET) throw new Error('PUID, PGID, QBIT_PASSWORD and SESSION_SECRET must be set')

function own(path) {
  try {
    chownSync(path, Number(PUID), Number(PGID))
  } catch (e) {
    console.warn(`[init] could not hand ${path} to ${PUID}:${PGID}: ${e.message}`) // e.g. an NFS share with root squash
  }
}

// TRaSH-guide layout: downloads and media share one /data tree, so imports are instant hardlinks, not copies.
for (const dir of ['torrents/movies', 'torrents/tv', 'torrents/books', 'usenet/incomplete', 'usenet/complete', 'media/movies', 'media/tv', 'media/audiobooks', 'media/podcasts', 'media/books']) {
  const [parent] = dir.split('/')
  mkdirSync(`${data}/${dir}`, { recursive: true })
  own(`${data}/${parent}`)
  own(`${data}/${dir}`)
}
for (const dir of ['arrmy', 'qbittorrent/qBittorrent', 'audiobookshelf/config', 'audiobookshelf/metadata', 'lazylibrarian', 'tautulli', 'sabnzbd', 'autobrr', 'tdarr/server', 'tdarr/configs', 'tdarr/logs', 'tdarr/temp', 'kometa', 'doctor']) {
  mkdirSync(`${config}/${dir}`, { recursive: true })
  own(`${config}/${dir}`)
}

const conf = `${config}/qbittorrent/qBittorrent/qBittorrent.conf`
if (!existsSync(conf)) {
  // qBittorrent only accepts a PBKDF2-SHA512 hash (16-byte salt, 100k rounds).
  const salt = randomBytes(16)
  const hash = pbkdf2Sync(QBIT_PASSWORD, salt, 100000, 64, 'sha512')
  const lines = [
    '[LegalNotice]',
    'Accepted=true',
    '',
    '[BitTorrent]',
    'Session\\DefaultSavePath=/data/torrents',
    'Session\\DisableAutoTMMByDefault=false',
    'Session\\QueueingSystemEnabled=false', // seed and download everything at once, not a few at a time
    '',
    '[Preferences]',
    'WebUI\\Port=8080',
    'WebUI\\LocalHostAuth=false', // only gluetun shares qBittorrent's localhost; it sets the forwarded port
    'WebUI\\HostHeaderValidation=false', // else it refuses the browser, whose port (QBIT_PORT) differs from 8080 inside Docker
    'WebUI\\Username=admin',
    `WebUI\\Password_PBKDF2="@ByteArray(${salt.toString('base64')}:${hash.toString('base64')})"`,
  ]
  writeFileSync(conf, `${lines.join('\n')}\n`)
  own(conf)
}

const books = `${config}/lazylibrarian/config.ini`
if (!existsSync(books)) {
  // LazyLibrarian reads on/off settings as numbers: 1, never True. Its API key is the one Arrmy derives
  // (src/lib/token.ts lazyLibrarianKey); keep the two in sync.
  const apiKey = createHmac('sha256', SESSION_SECRET).update('lazylibrarian').digest('hex').slice(0, 32)
  const lines = [
    '[API]',
    'api_enabled = 1',
    `api_key = ${apiKey}`,
    'ol_api = 1', // OpenLibrary, the default book search, is off until switched on
    '',
    '[WebServer]',
    'http_user = admin',
    `http_pass = ${QBIT_PASSWORD}`,
    '',
    '[General]',
    'ebook_dir = /data/media/books',
    'audio_dir = /data/media/audiobooks', // the same folder Audiobookshelf watches
    'download_dir = /data/torrents/books',
    '',
    '[TORRENT]',
    'tor_downloader_qbittorrent = 1',
    'keep_seeding = 1', // LazyLibrarian can't hardlink, so it copies the finished book and the torrent keeps seeding
    '',
    '[QBITTORRENT]',
    'qbittorrent_host = gluetun',
    'qbittorrent_port = 8080',
    'qbittorrent_user = admin',
    `qbittorrent_pass = ${QBIT_PASSWORD}`,
    'qbittorrent_label = books',
    '',
    '[PostProcess]',
    'audiobook_dest_folder = $Author/$Title',
    '',
    // Audiobook results under 50 MB are skipped: they're ebooks posted as audiobooks. LazyLibrarian files the setting here.
    '[MAGAZINES]',
    'reject_minaudio = 50',
    '',
    // AudioBook Bay through Arrmy's relay (src/lib/abbrelay.ts relayAddress), with the key audiobookBayToken derives
    '[ABB]',
    'abb = 1',
    `abb_host = http://arrmy:3001/abb/${createHmac('sha256', SESSION_SECRET).update('audiobookbay').digest('base64url')}`,
  ]
  writeFileSync(books, `${lines.join('\n')}\n`)
  own(books)
}
const watch = `${config}/tautulli/config.ini`
if (!existsSync(watch)) {
  // Its API key is the one Arrmy derives (src/lib/token.ts tautulliKey). Tautulli keeps a key it finds, and its
  // first-run wizard only asks for the Plex sign-in, with Plex's address already filled in.
  const lines = [
    '[General]',
    'api_enabled = 1',
    `api_key = ${createHmac('sha256', SESSION_SECRET).update('tautulli').digest('hex').slice(0, 32)}`,
    '',
    '[PMS]',
    'pms_ip = plex',
    'pms_port = 32400',
  ]
  writeFileSync(watch, `${lines.join('\n')}\n`)
  own(watch)
}
const usenet = `${config}/sabnzbd/sabnzbd.ini`
if (!existsSync(usenet)) {
  // Its API key is the one Arrmy derives (src/lib/token.ts sabnzbdKey). With no Usenet server in here, its first page
  // is the wizard that asks for one.
  const lines = [
    '__version__ = 19',
    '__encoding__ = utf-8',
    '[misc]',
    `api_key = ${createHmac('sha256', SESSION_SECRET).update('sabnzbd').digest('hex').slice(0, 32)}`,
    'username = admin',
    `password = ${QBIT_PASSWORD}`,
    'host_whitelist = sabnzbd,', // else it refuses Prowlarr, which calls it by this name
    'download_dir = /data/usenet/incomplete',
    'complete_dir = /data/usenet/complete',
    'bandwidth_max = 1M', // bytes a second: leaves room for the others on the home network
    '[categories]',
    '[[*]]',
    'name = *',
    '[[books]]',
    'name = books',
    'dir = books',
  ]
  writeFileSync(usenet, `${lines.join('\n')}\n`, { mode: 0o600 })
  own(usenet)
}
// gluetun's control server refuses everything until it has a role. This one lets The Doctarr (doctor.mjs gluetunKey
// derives the same key) see the VPN's IP and status and reconnect it, nothing else: GET /v1/vpn/settings shows the VPN login.
// Rewritten each deploy while it carries the marker; a file without it is the user's own and stays.
const ARRMY_MARK = '# Written by Arrmy (scripts/init.mjs). Delete this line to keep your own changes.'
const gluetunAuth = `${config}/gluetun/auth/config.toml`
if (!existsSync(gluetunAuth) || readFileSync(gluetunAuth, 'utf8').startsWith(ARRMY_MARK)) {
  mkdirSync(`${config}/gluetun/auth`, { recursive: true })
  const lines = [
    ARRMY_MARK,
    '[[roles]]',
    'name = "doctor"',
    'routes = ["GET /v1/publicip/ip", "GET /v1/vpn/status", "PUT /v1/vpn/status", "PUT /v1/vpn/settings"]',
    'auth = "apikey"',
    `apikey = "${createHmac('sha256', SESSION_SECRET).update('gluetun').digest('hex').slice(0, 32)}"`,
  ]
  writeFileSync(gluetunAuth, `${lines.join('\n')}\n`, { mode: 0o600 }) // gluetun runs as root, so root may keep it
}
console.log('[init] folders, qBittorrent login, LazyLibrarian, Tautulli, SABnzbd and gluetun settings ready')
