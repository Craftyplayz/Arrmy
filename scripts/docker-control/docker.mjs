// Everything docker-control does with Docker. A caller picks an action and a service name from fixed lists; every call is
// built here, a new container always from the old one's own settings.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { redactor } from '../doctarr/redact.mjs'

export const PROJECT = 'arrmy'
/** What may be touched. The Doctarr, docker-control and init are not in it. */
export const SERVICES = ['arrmy', 'gluetun', 'qbittorrent', 'flaresolverr', 'prowlarr', 'radarr', 'sonarr', 'lidarr', 'bazarr', 'sabnzbd', 'plex', 'audiobookshelf', 'backup', 'cloudflared', 'tautulli', 'prometheus', 'loki', 'alloy', 'grafana', 'node-exporter', 'exportarr-radarr', 'exportarr-sonarr', 'exportarr-lidarr', 'exportarr-prowlarr', 'qbittorrent-exporter', 'lazylibrarian', 'kavita', 'filer', 'mangarr', 'kapowarr', 'suwayomi']
/** Whatever SERVICES says: Audiobookshelf is pinned and protected, and Arrmy's own image is released on purpose. */
const NEVER_UPDATED = ['audiobookshelf', 'arrmy', 'filer', 'init', 'doctarr', 'docker-control']
// They live in gluetun's network, and lose it when gluetun restarts. vpn-lock too: left in the old network it would answer
// for a firewall that is gone, and a container whose gluetun no longer exists fails the next deploy of the stack.
// Last, so that trouble with it never keeps the apps from moving.
const IN_VPN = ['qbittorrent', 'flaresolverr', 'mangarr', 'suwayomi', 'vpn-lock']

/** Throws when this service may not get this action. */
export function mayTouch(service, action) {
  if (action === 'update' && NEVER_UPDATED.includes(service)) throw new Error(`${service} is never updated here`)
  if (!SERVICES.includes(service)) throw new Error(`"${service}" is not a container the Doctarr may touch. These are: ${SERVICES.join(', ')}`)
  if (!['restart', 'stop', 'start', 'recreate', 'rollback', 'record', 'update'].includes(action)) throw new Error(`Unknown action "${action}"`)
  if (service === 'audiobookshelf' && !['restart', 'rollback', 'record'].includes(action)) throw new Error('Audiobookshelf is protected: restart and rollback only')
}

const COMPOSE_IMAGE = 'com.docker.compose.image'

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

/**
 * What the stack set itself, without what came from the image: Docker describes both together, and a new image must bring
 * its own command, environment and labels. Docker fills in from the image whatever is left out here.
 */
export function ownConfig(config, image, bound = {}) {
  const own = { ...config }
  const drop = (key, from = image) => { if (isDeepStrictEqual(own[key], from[key])) delete own[key] }
  const without = (map, other) => Object.fromEntries(Object.entries(map ?? {}).filter(([k, v]) => !isDeepStrictEqual(v, other?.[k])))
  for (const key of ['WorkingDir', 'User', 'StopSignal', 'Shell']) drop(key)
  // Docker takes the image's command only together with the image's entrypoint
  if (isDeepStrictEqual(own.Entrypoint ?? null, image.Entrypoint ?? null)) { delete own.Entrypoint; drop('Cmd') }
  own.Env = (config.Env ?? []).filter((e) => !image.Env?.includes(e))
  own.Labels = without(config.Labels, image.Labels)
  own.Volumes = without(config.Volumes, image.Volumes)
  own.ExposedPorts = Object.fromEntries(Object.entries(config.ExposedPorts ?? {}).filter(([port]) => port in bound || !image.ExposedPorts?.[port]))
  if (config.Healthcheck) own.Healthcheck = without(config.Healthcheck, image.Healthcheck)
  return own
}

/** "host:5000/name:tag" as Docker wants it: without a tag it would pull every one. */
const nameAndTag = (ref) => { const [, name, tag = 'latest'] = /^(.*?)(?::([^/:]+))?$/.exec(ref); return [encodeURIComponent(name), encodeURIComponent(tag)] }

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

/** One request to Docker's socket. limit: how long it may take in all, for the one that may take minutes. */
export const overSocket = (socketPath) => (method, path, body, limit) => new Promise((ok, fail) => {
  const req = request({ socketPath, method, path, headers: { Host: 'docker', ...(body && { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }) }, timeout: limit ?? 90_000, ...(limit && { signal: AbortSignal.timeout(limit) }) }, (res) => {
    const parts = []
    res.on('data', (part) => parts.push(part)).on('end', () => ok({ status: res.statusCode, body: Buffer.concat(parts) })).on('error', fail)
  })
  req.on('timeout', () => req.destroy(new Error('no answer'))).on('error', fail).end(body)
})

/** send(method, path, body): how a request reaches Docker. */
export function docker(send, { wait = (ms) => new Promise((ok) => setTimeout(ok, ms)), healthy = 180_000, pulling = 15 * 60_000, records = '/records' } = {}) {
  const nameOf = (service) => `${PROJECT}-${service}-1`

  // One small file per service: { at, ref, image } to roll back to, and { bad }, the image that did not work. No settings,
  // so no passwords: a rollback takes those from the container that is there.
  function load(service) {
    try { return JSON.parse(readFileSync(join(records, `${service}.json`), 'utf8')) } catch (error) {
      if (error.code === 'ENOENT') return {}
      throw error
    }
  }
  function save(service, record) {
    const file = join(records, `${service}.json`)
    mkdirSync(records, { recursive: true })
    writeFileSync(`${file}.part`, JSON.stringify(record))
    renameSync(`${file}.part`, file)
  }

  async function call(method, path, data, ok = [], limit = undefined) {
    const what = `Docker ${method} ${path.split('?')[0]}`
    const response = await send(method, path, data && JSON.stringify(data), limit).catch((error) => { throw new Error(`${what}: ${error.code ?? error.message}`) })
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
    try {
      await act(service, 'stop', '?t=30')
      await act(service, 'rename', `?name=${nameOf(service)}-old`)
    } catch (error) {
      await act(service, 'start')
      throw error
    }
    try {
      await call('POST', `/containers/create?name=${nameOf(service)}`, create)
      await act(service, 'start')
      await up(service)
    } catch (error) {
      await remove(service)
      await act(service, 'rename', `?name=${nameOf(service)}`, '-old')
      await act(service, 'start')
      // it is a new network even in the same container
      if (service === 'gluetun') for (const s of IN_VPN) await act(s, 'restart', '?t=30').catch((e) => console.error(`[docker-control] ${e.message}`))
      throw new Error(`${error.message}. The old container was put back`)
    }
    // the new one works; the next replace removes a leftover too
    await remove(service, '-old').catch((error) => console.error(`[docker-control] ${error.message}`))
  }

  const image = async (name) => JSON.parse((await call('GET', `/images/${name}/json`)).body.toString('utf8'))
  /** Makes a name mean this image again: a pull moves it, and recreate and Portainer go by the name. */
  const tag = async (ref, id) => { const [repo, t] = nameAndTag(ref); await call('POST', `/images/${id}/tag?repo=${repo}&tag=${t}`) }
  async function pull(ref) {
    const [name, t] = nameAndTag(ref)
    const { body } = await call('POST', `/images/create?fromImage=${name}&tag=${t}`, undefined, [], pulling)
    // Docker answers 200 first and says what went wrong in the progress lines
    const failed = body.toString('utf8').split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line)).find((line) => line.error)
    if (failed) throw new Error(`${ref} could not be pulled: ${String(failed.error).slice(0, 300)}`)
  }
  /** The same container on whatever image ref means now. */
  async function moveTo(service, container, ref) {
    const { Config } = await image(container.Image)
    const own = { ...container, Config: ownConfig(container.Config, Config ?? {}, container.HostConfig.PortBindings ?? {}) }
    // Compose makes a container again when this label is not the image its tag means now: the next release would restart the app a second time
    if (COMPOSE_IMAGE in own.Config.Labels) own.Config.Labels[COMPOSE_IMAGE] = (await image(ref)).Id
    await replace(service, createBody(own, { image: ref, vpnId: '' }))
  }
  /** Images nothing uses or names any more. Docker itself refuses one that a container has. */
  async function clean(ids) {
    for (const id of new Set(ids.filter(Boolean))) {
      try {
        if (!(await image(id)).RepoTags?.length) await call('DELETE', `/images/${id}`, undefined, [404, 409])
      } catch (error) { console.error(`[docker-control] ${error.message}`) }
    }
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
      const record = load(service)
      if (!record.image) throw new Error(`No earlier image of ${service} is recorded, so there is nothing to roll back to`)
      const container = await need(service)
      if (container.Image === record.image) throw new Error(`${service} already runs the image it had on ${record.at}`)
      await tag(record.ref, record.image)
      try { await moveTo(service, container, record.ref) } catch (error) {
        await tag(container.Config.Image, container.Image)
        throw error
      }
      save(service, { bad: container.Image }) // the nightly update leaves this one alone
      return `Rolled ${service} back to the image it had on ${record.at}${await followers(service, replace)}`
    },
    /** Remembers the image a service has now, for a later rollback. update does this by itself. */
    async record(service) {
      mayTouch(service, 'record')
      const container = await need(service)
      save(service, { ...load(service), at: new Date().toISOString(), ref: container.Config.Image, image: container.Image })
      return `Recorded the image ${service} has now`
    },
    /**
     * The newest image of the name the container already has. state: 'unchanged'; 'skipped', the registry still has the image
     * that did not work; 'updated', though error is set when what shares its network did not follow; 'failed', the old
     * container was put back. It throws when nothing was changed.
     */
    async update(service) {
      mayTouch(service, 'update')
      const container = await need(service)
      const ref = container.Config.Image, from = container.Image
      if (ref.includes('@') || ref.startsWith('sha256:')) throw new Error(`${service} is pinned to one exact image`)
      const before = load(service)
      await pull(ref)
      const to = (await image(ref)).Id
      if (to === from) return { state: 'unchanged', from, to }
      if (to === before.bad) {
        await tag(ref, from)
        return { state: 'skipped', from, to }
      }
      try {
        save(service, { at: new Date().toISOString(), ref, image: from })
        await moveTo(service, container, ref)
      } catch (error) {
        await tag(ref, from)
        // shortcut: an image is also blamed when Docker itself failed, so that service waits for the next version; tell them
        // apart if it ever happens
        save(service, { ...before, bad: to })
        return { state: 'failed', from, to, error: error.message }
      }
      try { await followers(service, replace) } catch (error) { return { state: 'updated', from, to, error: error.message } }
      await clean([before.image, before.bad].filter((id) => id !== from && id !== to)) // from stays, for a rollback
      return { state: 'updated', from, to }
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
    /** A recreate that was cut off leaves the old container stopped and renamed, and at most a new one that never started: put it back. */
    async recover() {
      for (const service of SERVICES) {
        const now = await inspect(service)
        if (!(await inspect(service, '-old')) || (now && now.State.Status !== 'created')) continue
        if (now) await remove(service)
        await act(service, 'rename', `?name=${nameOf(service)}`, '-old')
        await act(service, 'start')
        console.log(`[docker-control] put ${service} back after an interrupted recreate`)
      }
    },
  }
}
