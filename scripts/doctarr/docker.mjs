// Every Docker call the Doctarr can make, through the socket proxy. Claude picks an action and a service name from fixed
// lists; everything sent to Docker is built here from the container's own settings.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const PROJECT = 'arrmy'
/** What may be touched. The Doctarr itself, its socket proxy and init are not in it. Keep docker-proxy's list in the compose file the same. */
export const SERVICES = ['arrmy', 'gluetun', 'qbittorrent', 'flaresolverr', 'prowlarr', 'radarr', 'sonarr', 'bazarr', 'sabnzbd', 'plex', 'audiobookshelf', 'backup', 'cloudflared']
const IN_VPN = ['qbittorrent', 'flaresolverr'] // they live in gluetun's network, and lose it when gluetun restarts

/** Throws when this service may not get this action. */
export function mayTouch(service, action) {
  if (!SERVICES.includes(service)) throw new Error(`"${service}" is not a container the Doctarr may touch. These are: ${SERVICES.join(', ')}`)
  if (!['restart', 'recreate', 'rollback'].includes(action)) throw new Error(`Unknown action "${action}"`)
  if (service === 'audiobookshelf' && action === 'recreate') throw new Error('Audiobookshelf is protected: restart and rollback only')
}

/** The same container again: its own settings, as Docker describes them. */
export function createBody(container, { image = container.Config.Image, vpnId } = {}) {
  const { Hostname, Domainname, MacAddress, ExposedPorts, ...config } = container.Config
  const HostConfig = { ...container.HostConfig }
  const shared = HostConfig.NetworkMode?.startsWith('container:')
  if (shared) HostConfig.NetworkMode = `container:${vpnId}` // gluetun's id changes when it is recreated
  const own = container.Id.slice(0, 12)
  return {
    ...config,
    // Docker refuses a hostname or exposed ports on a container that uses another one's network
    ...(!shared && ExposedPorts && { ExposedPorts }),
    ...(!shared && Hostname && Hostname !== own && { Hostname }),
    Image: image,
    HostConfig,
    NetworkingConfig: {
      EndpointsConfig: shared ? {} : Object.fromEntries(Object.entries(container.NetworkSettings.Networks ?? {}).map(([name, n]) => [
        name, { Aliases: (n.Aliases ?? []).filter((a) => a !== own), IPAMConfig: n.IPAMConfig, Links: n.Links, DriverOpts: n.DriverOpts },
      ])),
    },
  }
}

/** Docker sends stdout and stderr interleaved in frames: 1 byte stream, 3 empty, 4 length. */
export function demux(buffer) {
  const parts = []
  for (let at = 0; at + 8 <= buffer.length;) {
    if (buffer[at] > 2 || buffer.readUIntBE(at + 1, 3)) return buffer.toString('utf8') // a terminal's plain output
    const end = at + 8 + buffer.readUInt32BE(at + 4)
    parts.push(buffer.subarray(at + 8, end))
    at = end
  }
  return Buffer.concat(parts).toString('utf8')
}

export function docker(host, state, { wait = (ms) => new Promise((ok) => setTimeout(ok, ms)), healthy = 180_000 } = {}) {
  const root = (host ?? '').replace(/^tcp:/, 'http:')
  const file = join(state, 'rollback.json')
  const nameOf = (service) => `${PROJECT}-${service}-1`

  async function call(method, path, body, ok = []) {
    const response = await fetch(root + path, {
      method, signal: AbortSignal.timeout(90_000),
      ...(body && { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }),
    }).catch((error) => { throw new Error(`Docker ${method} ${path.split('?')[0]}: ${error.cause?.code ?? error.message}`) })
    if (response.ok || ok.includes(response.status)) return response
    throw new Error(`Docker ${method} ${path.split('?')[0]}: ${response.status} ${(await response.text()).slice(0, 300)}`)
  }

  /** The container of a service, only if it really belongs to this stack. */
  async function inspect(service, suffix = '') {
    const response = await call('GET', `/containers/${nameOf(service)}${suffix}/json`, undefined, [404])
    if (response.status === 404) return null
    const container = await response.json()
    const labels = container.Config?.Labels ?? {}
    if (labels['com.docker.compose.project'] !== PROJECT || labels['com.docker.compose.service'] !== service) throw new Error(`${nameOf(service)} is not part of the ${PROJECT} stack`)
    return container
  }
  async function need(service) {
    return (await inspect(service)) ?? Promise.reject(new Error(`There is no ${service} container. Only a redeploy of the stack in Portainer can make it`))
  }
  const act = (service, action, query = '', suffix = '') => call('POST', `/containers/${nameOf(service)}${suffix}/${action}${query}`, undefined, [304])
  const remove = (service, suffix = '') => call('DELETE', `/containers/${nameOf(service)}${suffix}?force=true`, undefined, [404])

  /** Waits until it runs and is healthy (or has run for 10 seconds, when it has no health check). */
  async function up(service) {
    for (let waited = 0; ; waited += 5000) {
      await wait(5000)
      const { State } = await need(service)
      if (State.Restarting || !State.Running) throw new Error(`${service} does not stay up (exit code ${State.ExitCode})`)
      if (State.Health ? State.Health.Status === 'healthy' : waited >= 5000) return
      if (State.Health?.Status === 'unhealthy' || waited >= healthy) throw new Error(`${service} runs but is ${State.Health?.Status}`)
    }
  }

  async function replace(service, body) {
    const old = await need(service)
    const vpn = old.HostConfig.NetworkMode?.startsWith('container:') ? await need('gluetun') : undefined
    const create = body ? { ...body, HostConfig: { ...body.HostConfig, ...(vpn && { NetworkMode: `container:${vpn.Id}` }) } } : createBody(old, { vpnId: vpn?.Id })
    await remove(service, '-old')
    await act(service, 'stop', '?t=30')
    await act(service, 'rename', `?name=${nameOf(service)}-old`)
    try {
      await call('POST', `/containers/create?name=${nameOf(service)}`, create)
      await act(service, 'start')
      await up(service)
    } catch (error) {
      await remove(service)
      await act(service, 'rename', `?name=${nameOf(service)}`, '-old')
      await act(service, 'start')
      throw new Error(`${error.message}. The old container was put back`)
    }
    await remove(service, '-old')
  }

  const records = () => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {})
  const followers = async (service, action) => {
    if (service !== 'gluetun') return ''
    for (const s of IN_VPN) await action(s)
    return `, then ${IN_VPN.join(' and ')}, which use its network`
  }
  const restart = async (service) => {
    await need(service)
    await act(service, 'restart', '?t=30')
    await up(service)
  }

  return {
    async list() {
      const filters = encodeURIComponent(JSON.stringify({ label: [`com.docker.compose.project=${PROJECT}`] }))
      const all = await (await call('GET', `/containers/json?all=true&filters=${filters}`)).json()
      return all
        .filter((c) => c.Labels?.['com.docker.compose.project'] === PROJECT && !c.Names?.[0]?.endsWith('-old'))
        .map((c) => ({ service: c.Labels['com.docker.compose.service'], state: c.State, status: c.Status, health: /\((healthy|unhealthy|health: starting)\)/.exec(c.Status)?.[1] ?? null, image: c.Image }))
    },
    async logs(service, lines) {
      if (!SERVICES.includes(service)) throw new Error(`No logs for "${service}". These have: ${SERVICES.join(', ')}`)
      await need(service)
      return demux(Buffer.from(await (await call('GET', `/containers/${nameOf(service)}/logs?stdout=1&stderr=1&timestamps=1&tail=${lines}`)).arrayBuffer()))
    },
    async restart(service) {
      mayTouch(service, 'restart')
      await restart(service)
      return `Restarted ${service}${await followers(service, restart)}`
    },
    async recreate(service) {
      mayTouch(service, 'recreate')
      await replace(service)
      return `Recreated ${service} with the same settings${await followers(service, replace)}`
    },
    async rollback(service) {
      mayTouch(service, 'rollback')
      const record = records()[service]
      if (!record) throw new Error(`No earlier image of ${service} is recorded, so there is nothing to roll back to`)
      await replace(service, record.body)
      return `Rolled ${service} back to the image it had on ${record.at}${await followers(service, replace)}`
    },
    /** For the nightly updates (stage 2): call this right before a container is updated. */
    async record(service) {
      const container = await need(service)
      const body = createBody(container, { image: container.Image, vpnId: '' })
      writeFileSync(file, JSON.stringify({ ...records(), [service]: { at: new Date().toISOString(), body } }), { mode: 0o600 })
    },
    /** While its config file is edited: some apps write their own copy back when they stop. */
    async whileStopped(service, change) {
      mayTouch(service, 'restart')
      await need(service)
      await act(service, 'stop', '?t=30')
      try { change() } finally { await act(service, 'start') }
      await up(service)
    },
    /** A recreate that was cut off leaves only the old container, stopped and renamed: put it back. */
    async recover() {
      for (const service of SERVICES) {
        if (!(await inspect(service, '-old')) || (await inspect(service))) continue
        await act(service, 'rename', `?name=${nameOf(service)}`, '-old')
        await act(service, 'start')
        console.log(`[doctarr] put ${service} back after an interrupted recreate`)
      }
    },
  }
}
