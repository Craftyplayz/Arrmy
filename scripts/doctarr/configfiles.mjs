// The apps' own config files. Only these keys can be written, and only with a value the stack works with, so no edit can
// open a login, lift the upload cap, take a torrent out of the VPN or make an app run a program.
import { closeSync, constants, ftruncateSync, openSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { join, sep } from 'node:path'

const servarr = (port) => ({
  file: 'config.xml',
  line: (key) => new RegExp(`(<${key}>)([^<]*)(</${key}>)`, 'g'),
  keys: { Port: port, BindAddress: /^\*$/, UrlBase: /^$/, EnableSsl: /^False$/, LaunchBrowser: /^False$/, LogLevel: /^(info|debug|trace)$/ },
})
const ini = (key) => new RegExp(`^(${key.replaceAll('\\', '\\\\')}[ \\t]*=[ \\t]*)([^\\r\\n]*)()`, 'gm')
const bool = /^(true|false)$/

export const FILES = {
  radarr: servarr(/^7878$/),
  sonarr: servarr(/^8989$/),
  lidarr: servarr(/^8686$/),
  prowlarr: servarr(/^9696$/),
  qbittorrent: {
    file: 'qBittorrent/qBittorrent.conf', line: ini,
    keys: {
      'Session\\Port': /^[1-9]\d{3,4}$/, 'Session\\Interface': /^tun0$/, 'Session\\InterfaceName': /^tun0$/, 'Session\\DefaultSavePath': /^\/data\/torrents$/,
      'Session\\QueueingSystemEnabled': /^false$/, 'Session\\DHTEnabled': bool, 'Session\\PeXEnabled': bool, 'Session\\LSDEnabled': bool,
      'Session\\MaxConnections': /^[1-9]\d{1,3}$/, 'WebUI\\Port': /^8080$/, 'WebUI\\Address': /^\*$/,
    },
  },
  bazarr: { file: 'config/config.yaml', line: (key) => new RegExp(`^( +${key}:[ \\t]*)([^\\r\\n]*)()`, 'gm'), keys: { debug: bool, base_url: /^''$/ } },
  sabnzbd: {
    file: 'sabnzbd.ini', line: ini,
    keys: { port: /^8080$/, log_level: /^[0-2]$/, download_dir: /^\/data\/usenet\/incomplete$/, complete_dir: /^\/data\/usenet\/complete$/, cache_limit: /^\d{1,4}M$/ },
  },
}

function pathOf(app, stack) {
  if (!Object.hasOwn(FILES, app)) throw new Error(`No config file for "${app}". These have one: ${Object.keys(FILES).join(', ')}`)
  const root = realpathSync(join(stack, app))
  const path = realpathSync(join(root, FILES[app].file))
  // an app could swap its file for a link to somewhere else in this container
  if (!path.startsWith(root + sep)) throw new Error(`${app}'s config file is a link out of its folder`)
  if (statSync(path).size > 1_000_000) throw new Error(`${app}'s config file is too large`)
  return path
}

export const readConfig = (app, stack) => readFileSync(pathOf(app, stack), 'utf8')

/** Checks everything first; returns the old value and the function that writes. */
export function configChange(app, key, value, stack) {
  const path = pathOf(app, stack)
  const { keys, line } = FILES[app]
  if (!Object.hasOwn(keys, key)) throw new Error(`"${key}" cannot be changed in ${app}'s file. These can: ${Object.keys(keys).join(', ')}`)
  if (!keys[key].test(value)) throw new Error(`"${value}" is not allowed for ${key}. It must match ${keys[key]}`)
  const matches = [...readFileSync(path, 'utf8').matchAll(line(key))]
  if (matches.length !== 1) throw new Error(`${key} is not in ${app}'s file exactly once`)
  const write = () => {
    const now = readFileSync(pathOf(app, stack), 'utf8') // the app may have written it while stopping
    const text = now.replace(line(key), (_, before, _old, after) => before + value + after)
    const fd = openSync(path, constants.O_RDWR | (constants.O_NOFOLLOW ?? 0)) // not through a link made since the check
    try {
      ftruncateSync(fd)
      writeFileSync(fd, text)
    } finally { closeSync(fd) }
  }
  return { was: matches[0][2], write }
}
