// The only two things Claude can run: `get` (looks) and `fix` (changes). Each fix checks its words against fixed lists and
// reads the current state before it acts. Nothing here deletes media, torrents or Requests: those go to Arrmy, which asks
// the Admin in Discord and does it itself.
import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { configChange, FILES, readConfig } from './configfiles.mjs'

// PIA regions that forward ports (PIA's own server list, December 2026). gluetun refuses a name it does not know.
export const REGIONS = [
  'CA Montreal', 'CA Toronto', 'CA Ontario', 'CA Vancouver', 'UK London', 'UK Manchester', 'UK Southampton', 'Ireland', 'Netherlands', 'Belgium', 'France', 'Luxembourg',
  'Switzerland', 'DE Frankfurt', 'DE Berlin', 'Denmark', 'Norway', 'SE Stockholm', 'FI Helsinki', 'ES Madrid', 'Portugal', 'IT Milano', 'Austria', 'Czech Republic', 'Poland',
  'Romania', 'Iceland', 'AU Sydney', 'AU Melbourne', 'New Zealand', 'Singapore', 'JP Tokyo', 'Mexico', 'Brazil',
]

const bool = /^(true|false)$/
// qBittorrent settings the Doctarr may change. The upload limits are not in it, and see uploadGuard.
export const QBIT_KEYS = {
  current_network_interface: /^tun0$/, current_interface_address: /^$/, listen_port: /^[1-9]\d{3,4}$/, dht: bool, pex: bool, lsd: bool, queueing_enabled: /^false$/,
  max_connec: /^[1-9]\d{1,3}$/, max_connec_per_torrent: /^[1-9]\d{1,2}$/, announce_to_all_trackers: bool, announce_to_all_tiers: bool,
}
/** The 2 MB/s cap protects everyone else on the network. Nothing can raise it, not even the Admin's click. */
export function uploadGuard(key) {
  if (/up.*limit|limit.*up|upload|speed|scheduler|limit_(utp|tcp|lan)|ratelimit/i.test(key)) throw new Error('Refused: the upload cap and everything that affects it can never be changed')
}
const range = (min, max) => ({ test: (text) => /^(0|[1-9]\d{0,5})$/.test(text) && Number(text) >= min && Number(text) <= max, toString: () => `a whole number from ${min} to ${max}` })
// Not here on purpose: seed ratio and seed time (qBittorrent stops seeding at them), tags and redirect (they decide what
// goes through the VPN), addresses, keys and logins. One app may lack a key the other has: setting() looks.
const MEDIA_KEYS = {
  indexer: {
    enable: bool, enableRss: bool, enableAutomaticSearch: bool, enableInteractiveSearch: bool, priority: range(1, 50), minimumSeeders: range(0, 99),
    removeYear: bool, animeStandardFormatSearch: bool, rejectBlocklistedTorrentHashesWhileGrabbing: bool, downloadClientId: range(0, 999),
  },
  downloadclient: { enable: bool, priority: range(1, 50) },
  // maximumSize: the Wiring keeps it at 0 (no limit). rssSyncInterval: 0 would switch RSS off, and the apps refuse 1 to 9.
  config: { minimumAge: range(0, 120), retention: range(0, 9999), maximumSize: range(0, 0), rssSyncInterval: range(10, 120), preferIndexerFlags: bool, availabilityDelay: range(0, 30) },
}
export const ARR_KEYS = {
  radarr: MEDIA_KEYS, sonarr: MEDIA_KEYS, lidarr: MEDIA_KEYS,
  prowlarr: { indexer: { enable: bool, priority: range(1, 50), 'torrentBaseSettings.appMinimumSeeders': range(1, 99) } },
}
const value = (text) => (/^(true|false|\d+)$/.test(text) ? JSON.parse(text) : text)

const id = (text) => {
  if (!/^\d{1,9}$/.test(text ?? '')) throw new Error(`"${text}" is not a number`)
  return Number(text)
}
const oneOf = (text, list, what) => {
  if (!list.includes(text)) throw new Error(`"${text}" is not a ${what}. These are: ${list.join(', ')}`)
  return text
}
const allowed = (keys, key, text) => {
  if (!Object.hasOwn(keys, key)) throw new Error(`"${key}" cannot be changed. These can: ${Object.keys(keys).join(', ')}`)
  if (!keys[key].test(text ?? '')) throw new Error(`"${text}" is not allowed for ${key}. It must be ${keys[key]}`)
}

/** Name and time of the newest finished backup, or null. */
export function backups(dir) {
  return readdirSync(dir).filter((f) => /^arrmy-.*\.tar\.gz$/.test(f))
    .map((name) => { const s = statSync(join(dir, name)); return { name, at: s.mtime.toISOString(), bytes: s.size } })
    .sort((a, b) => b.at.localeCompare(a.at))
}

/** ask(op, data): Arrmy's internal API, about the Problem of the current run. */
export function commands({ apps, docker, ask, stack = '/stack', backupDir = '/backups', wait = (ms) => new Promise((ok) => setTimeout(ok, ms)) }) {
  const { qbit, arr, gluetun } = apps

  async function torrent(action, hash) {
    if (!/^([0-9a-f]{40}|[0-9a-f]{64})$/i.test(hash ?? '')) throw new Error('Give the torrent\'s full hash')
    const [found] = await qbit(`/torrents/info?hashes=${hash}`)
    if (!found) throw new Error('qBittorrent has no torrent with that hash')
    if (action === 'resume') {
      await qbit('/torrents/start', { hashes: hash }).catch((error) => {
        if (error.status !== 404) throw error
        return qbit('/torrents/resume', { hashes: hash }) // its name before qBittorrent 5
      })
    } else await qbit(`/torrents/${action}`, { hashes: hash })
    return `Asked qBittorrent to ${action} "${found.name}" (it was ${found.state}, ${Math.round(found.progress * 100)}%)`
  }

  /** qBittorrent's own word: gluetun can report healthy while it is cut off. */
  async function connection(tries) {
    let last
    for (let i = 0; i < tries; i++) {
      await wait(5000)
      try {
        const { connection_status } = await qbit('/transfer/info')
        const { listen_port } = await qbit('/app/preferences')
        last = { connection_status, listen_port }
        if (connection_status !== 'disconnected' && listen_port) break
      } catch (error) { last = { connection_status: 'disconnected', listen_port: 0, error: error.message } }
    }
    return last
  }

  async function vpn(region) {
    oneOf(region, REGIONS, 'PIA region with port forwarding')
    const now = (await gluetun('/v1/vpn/settings'))?.provider?.server_selection?.regions ?? []
    if (now.length === 1 && now[0].toLowerCase() === region.toLowerCase()) {
      await gluetun('/v1/vpn/status', { status: 'stopped' })
      await gluetun('/v1/vpn/status', { status: 'running' })
    } else await gluetun('/v1/vpn/settings', { provider: { server_selection: { regions: [region] } } })
    await connection(36) // 3 minutes, for the tunnel and then the forwarded port
    await docker.restart('qbittorrent')
    await docker.restart('flaresolverr')
    await docker.restart('mangarr')
    await docker.restart('suwayomi')
    const { connection_status, listen_port, error } = await connection(24)
    const report = `VPN moved to ${region}. qBittorrent says: ${connection_status}, port ${listen_port || 'none'}${error ? ` (${error})` : ''}`
    if (connection_status === 'disconnected' || !listen_port) throw new Error(report)
    return report
  }

  async function indexer(action, text, address) {
    oneOf(action, ['enable', 'disable', 'test', 'url', 'sync'], 'thing to do with an indexer')
    if (action === 'sync') {
      await arr('prowlarr', '/command', 'POST', { name: 'ApplicationIndexerSync' })
      // Prowlarr reports the command as completed even when an app refused an indexer
      return 'Prowlarr is sending its indexers to Radarr, Sonarr and Lidarr. Check with get radarr /indexer in a minute; if one is still missing, get logs prowlarr says why'
    }
    const current = await arr('prowlarr', `/indexer/${id(text)}`)
    if (action === 'test') {
      await arr('prowlarr', '/indexer/test', 'POST', current, 180_000)
      return `${current.name} passed Prowlarr's test`
    }
    if (action === 'url') {
      const urls = current.indexerUrls ?? []
      oneOf(address, urls, `known address of ${current.name}`)
      const field = current.fields.find((f) => f.name === 'baseUrl')
      if (!field) throw new Error(`${current.name} has no address to change`)
      field.value = address
    } else current.enable = action === 'enable'
    await arr('prowlarr', `/indexer/${current.id}`, 'PUT', current, 180_000)
    return `${current.name}: ${action}${address ? ` ${address}` : ''}`
  }

  async function setting(app, ...words) {
    if (app === 'qbittorrent') {
      const [key, text, ...more] = words
      uploadGuard(key ?? '')
      if (more.length) throw new Error('Usage: fix setting qbittorrent <key> <value>')
      allowed(QBIT_KEYS, key, text)
      const before = (await qbit('/app/preferences'))[key]
      await qbit('/app/setPreferences', { json: JSON.stringify({ [key]: value(text) }) })
      return `qbittorrent ${key}: ${before} -> ${text}`
    }
    oneOf(app, Object.keys(ARR_KEYS), 'app with settings here')
    const [kind, which, key, text, ...more] = words
    if (more.length) throw new Error('Usage: fix setting <radarr|sonarr|lidarr|prowlarr> <indexer|downloadclient> <id> <key> <value>, or fix setting <radarr|sonarr|lidarr> config indexer <key> <value>')
    const keys = ARR_KEYS[app][oneOf(kind, Object.keys(ARR_KEYS[app]), 'kind of setting')]
    uploadGuard(key ?? '')
    allowed(keys, key, text)
    const config = kind === 'config'
    const current = await arr(app, `/${kind}/${config ? oneOf(which, ['indexer'], 'group of settings') : id(which)}`)
    const name = config ? 'indexer options' : current.name
    const fieldOf = (k) => current.fields?.find((f) => f.name === k)
    const has = (k) => Object.hasOwn(current, k) || Boolean(fieldOf(k))
    if (!has(key)) throw new Error(`${app} ${name} has no ${key}. These can be changed: ${Object.keys(keys).filter(has).join(', ')}`)
    const [holder, at] = Object.hasOwn(current, key) ? [current, key] : [fieldOf(key), 'value']
    const before = holder[at]
    holder[at] = value(text)
    await arr(app, `/${kind}/${config ? 'indexer/' : ''}${current.id}`, 'PUT', current, 180_000)
    return `${app} ${name} ${key}: ${before} -> ${text}`
  }

  const GET = {
    problem: () => ask('problem'),
    request: () => ask('request'),
    releases: (how) => ask('releases', { fresh: how === 'new' }),
    stuck: () => ask('stuck'),
    disk: () => ask('disk'),
    titles: () => ask('titles'),
    containers: () => docker.list(),
    logs: (service, lines = '100') => docker.logs(service, Math.min(Math.max(id(lines), 1), 500)),
    config: (app) => readConfig(app, stack),
    backups: () => backups(backupDir),
  }
  const FIX = {
    search: () => ask('search'),
    grab: (number) => ask('grab', { number: id(number) }),
    torrent: (action, hash) => torrent(oneOf(action, ['recheck', 'reannounce', 'resume'], 'thing to do with a torrent'), hash),
    restart: (service) => docker.restart(service),
    recreate: (service) => docker.recreate(service),
    rollback: (service) => docker.rollback(service),
    vpn,
    indexer,
    setting,
    config: async (app, key, text) => {
      const { was, write } = configChange(app, key, text ?? '', stack)
      await docker.whileStopped(app, write)
      return `${app} ${FILES[app].file} ${key}: "${was}" -> "${text}"`
    },
    // these only ask: Arrmy writes the question from its own look at the thing, and acts on the Admin's click
    'ask-delete-movie': (number) => ask('ask', { action: 'movie', target: String(id(number)) }),
    'ask-delete-show': (number) => ask('ask', { action: 'show', target: String(id(number)) }),
    'ask-delete-torrent': (hash) => ask('ask', { action: 'torrent', target: String(hash) }),
    'ask-remove-request': () => ask('ask', { action: 'request', target: '' }),
  }

  const text = (result) => (typeof result === 'string' ? result : JSON.stringify(result, null, 1) ?? '')
  const run = (table, other) => async (words) => {
    if (!Array.isArray(words) || !words.every((w) => typeof w === 'string')) throw new Error('Not a command')
    const [name, ...rest] = words
    if (Object.hasOwn(table, name)) return text(await table[name](...rest))
    if (other && rest.length === 1) return text(await other(name, rest[0]))
    throw new Error(`Unknown: ${name}. Known: ${Object.keys(table).join(', ')}${other ? `, or an app and an API path (${apps.names.join(', ')})` : ''}`)
  }
  return { get: run(GET, (app, path) => apps.read(app, path)), fix: run(FIX) }
}
