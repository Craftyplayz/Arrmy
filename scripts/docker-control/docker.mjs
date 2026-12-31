// Everything docker-control does with Docker. A caller picks an action and a service name from fixed lists; every call is
// built here, a new container always from the old one's own settings.
import { request } from 'node:http'
import { redactor } from '../doctarr/redact.mjs'

export const PROJECT = 'arrmy'
/** What may be touched. The Doctarr, docker-control and init are not in it. */
export const SERVICES = ['arrmy', 'gluetun', 'qbittorrent', 'flaresolverr', 'prowlarr', 'radarr', 'sonarr', 'bazarr', 'sabnzbd', 'plex', 'audiobookshelf', 'backup', 'cloudflared']
const IN_VPN = ['qbittorrent', 'flaresolverr'] // they live in gluetun's network, and lose it when gluetun restarts

/** Throws when this service may not get this action. */
export function mayTouch(service, action) {
  if (!SERVICES.includes(service)) throw new Error(`"${service}" is not a container the Doctarr may touch. These are: ${SERVICES.join(', ')}`)
  if (!['restart', 'stop', 'start', 'recreate', 'rollback', 'record'].includes(action)) throw new Error(`Unknown action "${action}"`)
  if (service === 'audiobookshelf' && !['restart', 'rollback', 'record'].includes(action)) throw new Error('Audiobookshelf is protected: restart and rollback only')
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

/** One request to Docker's socket. */
export const overSocket = (socketPath) => (method, path, body) => new Promise((ok, fail) => {
  const req = request({ socketPath, method, path, headers: { Host: 'docker', ...(body && { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }) }, timeout: 90_000 }, (res) => {
    const parts = []
    res.on('data', (part) => parts.push(part)).on('end', () => ok({ status: res.statusCode, body: Buffer.concat(parts) })).on('error', fail)
  })
  req.on('timeout', () => req.destroy(new Error('no answer'))).on('error', fail).end(body)
})

/** send(method, path, body): how a request reaches Docker. */
export function docker(send, { wait = (ms) => new Promise((ok) => setTimeout(ok, ms)), healthy = 180_000 } = {}) {
  // shortcut: in memory, because it holds passwords and this service has no storage; a restart of docker-control forgets
  // them. Stage 2 should record and update in one go, or give it a volume.
  const records = new Map()
  const nameOf = (service) => `${PROJECT}-${service}-1`

  async function call(method, path, data, ok = []) {
    const what = `Docker ${method} ${path.split('?')[0]}`
    const response = await send(method, path, data && JSON.stringify(data)).catch((error) => { throw new Error(`${what}: ${error.code ?? error.message}`) })
    if (response.status < 300 || ok.includes(response.status)) return response
    const why = response.body.toString('utf8').slice(0, 300)
    if (!data) throw new Error(`${what}: ${response.status} ${why}`)
    // Docker may quote the settings it was sent, passwords included: those stay in this container's own log
    console.error(`[docker-control] ${what}: ${response.status} ${why}`)
    throw new Error(`${what}: ${response.status}. The reason is in docker-control's log`)
  }

  /** The container of a service, only if it really belongs to this stack. */
  async function inspect(service, suffix = '') {
    const response = await call('GET', `/containers/${nameOf(service)}${suffix}/json`, undefined, [404])
    if (response.status === 404) return null
    const container = JSON.parse(response.body.toString('utf8'))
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
    /** Field by field: a container's settings hold every password in the stack. */
    async list() {
      const found = await Promise.all(SERVICES.map(async (service) => {
        const container = await inspect(service).catch((error) => { if (/not part of/.test(error.message)) return null; throw error })
        return container && {
          service, state: container.State.Status, health: container.State.Health?.Status ?? null, image: container.Config.Image, startedAt: container.State.StartedAt,
        }
      }))
      return found.filter(Boolean)
    },
    async logs(service, lines) {
      if (!SERVICES.includes(service)) throw new Error(`No logs for "${service}". These have: ${SERVICES.join(', ')}`)
      await need(service)
      const { body } = await call('GET', `/containers/${nameOf(service)}/logs?stdout=1&stderr=1&timestamps=1&tail=${Math.min(Math.max(Math.trunc(Number(lines)) || 100, 1), 500)}`)
      // what the stack itself keeps secret is known here, whatever it looks like in a log
      const settings = (await Promise.all(SERVICES.map((s) => inspect(s).catch(() => null)))).flatMap((c) => c?.Config.Env ?? [])
      const secrets = settings.filter((e) => /^\w*(KEY|TOKEN|PASS|SECRET|CLAIM|_USER)\w*=/.test(e)).map((e) => e.slice(e.indexOf('=') + 1))
      return redactor(secrets)(demux(body)).slice(-100_000)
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
      const record = records.get(service)
      if (!record) throw new Error(`No earlier image of ${service} is recorded, so there is nothing to roll back to`)
      await replace(service, record.body)
      return `Rolled ${service} back to the image it had on ${record.at}${await followers(service, replace)}`
    },
    /** For the nightly updates (stage 2): right before a container is updated. */
    async record(service) {
      mayTouch(service, 'record')
      const container = await need(service)
      records.set(service, { at: new Date().toISOString(), body: createBody(container, { image: container.Image, vpnId: '' }) })
      return `Recorded the image ${service} has now`
    },
    async stop(service) {
      mayTouch(service, 'stop')
      await need(service)
      await act(service, 'stop', '?t=30')
      return `Stopped ${service}`
    },
    async start(service) {
      mayTouch(service, 'start')
      await need(service)
      await act(service, 'start')
      await up(service)
      return `Started ${service}`
    },
    /** A recreate that was cut off leaves only the old container, stopped and renamed: put it back. */
    async recover() {
      for (const service of SERVICES) {
        if (!(await inspect(service, '-old')) || (await inspect(service))) continue
        await act(service, 'rename', `?name=${nameOf(service)}`, '-old')
        await act(service, 'start')
        console.log(`[docker-control] put ${service} back after an interrupted recreate`)
      }
    },
  }
}
