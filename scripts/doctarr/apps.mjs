// The apps' APIs, with the keys only this server process has. Paths Claude gives are for reading; writes are in commands.mjs.
const PATH = /^\/[\w./%-]*(\?[\w=&%.,:+-]*)?$/

/** A path Claude typed, or an error: it must stay on the app's own API. */
export function checkedPath(path) {
  if (!PATH.test(path) || path.includes('//') || /\.\.|%2e|%2f|%5c/i.test(path)) throw new Error(`"${path}" is not an API path like /health or /queue?page=1`)
  return path
}

// SABnzbd changes things on GET too, so only modes that read, and never with a name (mode=queue&name=delete)
const SAB_MODES = ['queue', 'history', 'version', 'status', 'fullstatus', 'warnings', 'server_stats', 'get_cats']

// qBittorrent obeys a change sent as a GET, so what may be read is a list. The others' lists keep out reads that start work.
const READS = {
  qbittorrent: ['/app/version', '/app/preferences', '/transfer/info', '/torrents/info', '/torrents/properties', '/torrents/trackers', '/torrents/files', '/torrents/categories', '/sync/maindata', '/log/main'],
  bazarr: ['/system/status', '/system/health', '/system/tasks', '/system/logs', '/system/languages/profiles', '/badges', '/providers', '/movies', '/movies/wanted', '/movies/history', '/series', '/episodes', '/episodes/wanted', '/episodes/history'],
  gluetun: ['/v1/vpn/status', '/v1/vpn/settings', '/v1/openvpn/status', '/v1/publicip/ip'],
  plex: ['/identity'],
  audiobookshelf: ['/status'],
}

export function apps(env) {
  const url = {
    radarr: env.RADARR_URL || 'http://radarr:7878', sonarr: env.SONARR_URL || 'http://sonarr:8989', lidarr: env.LIDARR_URL || 'http://lidarr:8686', prowlarr: env.PROWLARR_URL || 'http://prowlarr:9696',
    bazarr: env.BAZARR_URL || 'http://bazarr:6767', sabnzbd: env.SABNZBD_URL || 'http://sabnzbd:8080', qbittorrent: env.QBIT_URL || 'http://gluetun:8080',
    gluetun: env.GLUETUN_URL || 'http://gluetun:8000', plex: env.PLEX_URL || 'http://plex:32400', audiobookshelf: env.ABS_URL || 'http://audiobookshelf:80',
  }
  const key = { radarr: env.RADARR_API_KEY, sonarr: env.SONARR_API_KEY, lidarr: env.LIDARR_API_KEY, prowlarr: env.PROWLARR_API_KEY }
  let cookie

  async function send(app, path, { method = 'GET', headers = {}, body, timeout = 60_000 } = {}) {
    // a redirect could lead a request, with its key, somewhere else
    const response = await fetch(url[app] + path, { method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(timeout) })
      .catch((error) => { throw new Error(`${app} does not answer: ${error.cause?.code ?? error.message}`) })
    const text = await response.text()
    if (response.ok) return { text, headers: response.headers }
    throw Object.assign(new Error(`${app} ${method} ${path.split('?')[0]}: ${response.status} ${text.slice(0, 500)}`), { status: response.status })
  }
  const parsed = (text) => { try { return JSON.parse(text) } catch { return text } }

  async function qbit(path, form) {
    for (let attempt = 0; ; attempt++) {
      if (cookie === undefined) {
        const { headers } = await send('qbittorrent', '/api/v2/auth/login', { method: 'POST', body: new URLSearchParams({ username: 'admin', password: env.QBIT_PASSWORD ?? '' }) })
        cookie = headers.getSetCookie()[0]?.split(';')[0] ?? ''
      }
      try {
        return parsed((await send('qbittorrent', `/api/v2${path}`, { headers: { Cookie: cookie }, ...(form && { method: 'POST', body: new URLSearchParams(form) }) })).text)
      } catch (error) {
        if (attempt || error.status !== 403) throw error
        cookie = undefined // the session expired, or qBittorrent restarted
      }
    }
  }
  const arr = async (app, path, method, data, timeout) =>
    parsed((await send(app, `/api/${app === 'radarr' || app === 'sonarr' ? 'v3' : 'v1'}${path}`, {
      method, timeout, headers: { 'X-Api-Key': key[app] ?? '', ...(data && { 'Content-Type': 'application/json' }) }, body: data && JSON.stringify(data),
    })).text)
  const gluetun = async (path, data) =>
    parsed((await send('gluetun', path, { method: data ? 'PUT' : 'GET', headers: { 'X-API-Key': env.GLUETUN_API_KEY ?? '' }, body: data && JSON.stringify(data), timeout: 120_000 })).text)

  return {
    qbit, arr, gluetun,
    names: Object.keys(url),
    /** Anything Claude may read. */
    async read(app, typed) {
      if (!Object.hasOwn(url, app)) throw new Error(`No app "${app}". These have an API: ${Object.keys(url).join(', ')}`)
      const path = checkedPath(typed)
      if (app in READS && !READS[app].includes(path.split('?')[0])) throw new Error(`${app}: only ${READS[app].join(', ')}`)
      if (app in key) return arr(app, path, 'GET')
      if (app === 'qbittorrent') return qbit(path)
      if (app === 'gluetun') return gluetun(path)
      if (app === 'bazarr') return parsed((await send(app, `/api${path}`, { headers: { 'X-API-KEY': env.BAZARR_API_KEY ?? '' } })).text)
      if (app === 'sabnzbd') {
        const query = new URLSearchParams(path.split('?')[1])
        if (query.getAll('mode').length !== 1 || !SAB_MODES.includes(query.get('mode')) || query.has('name')) throw new Error(`SABnzbd: only /?mode=<${SAB_MODES.join('|')}>`)
        query.set('output', 'json')
        query.set('apikey', env.SABNZBD_API_KEY ?? '')
        return parsed((await send(app, '/api', { method: 'POST', body: query })).text)
      }
      return parsed((await send(app, path, { headers: { Accept: 'application/json' } })).text)
    },
  }
}
