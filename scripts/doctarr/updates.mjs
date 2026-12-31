// The nightly updates. Plain code on a timer: Claude has no command for it, and none of this uses a model.
import { setTimeout as sleep } from 'node:timers/promises'
import { backups } from './commands.mjs'

const MINUTE = 60_000
/** One at a time, in this order: the VPN before what lives in its network, the public tunnel last. */
export const ORDER = ['gluetun', 'qbittorrent', 'flaresolverr', 'prowlarr', 'radarr', 'sonarr', 'lidarr', 'bazarr', 'sabnzbd', 'lazylibrarian', 'kavita', 'mangarr', 'suwayomi', 'kapowarr', 'plex', 'tautulli', 'backup', 'prometheus', 'loki', 'alloy', 'grafana', 'node-exporter', 'exportarr-radarr', 'exportarr-sonarr', 'exportarr-lidarr', 'exportarr-prowlarr', 'qbittorrent-exporter', 'cloudflared']
/** How long after UPDATES_AT a night may still start: an investigation or the backup may take a little longer. */
export const WINDOW = 60 * MINUTE
export const BACKUP_FRESH = 3 * 60 * MINUTE
// shortcut: an app that breaks only after these 2 minutes keeps its new version and becomes a normal Problem; watch longer if
// that happens. A rollback changes the image, not the settings: when an app cannot read what the newer version converted,
// tonight's backup has the old ones and putting them back is by hand.
/** An app works when it has run this long without a restart, and has not managed when this much time has passed. */
export const STEADY = 2 * MINUTE
export const LIMIT = 5 * MINUTE
const POLL = 5000

/** tell(data): the outcome for one service, to Arrmy. */
export function updates({ env, docker, tell, backupDir, redact, wait = (ms) => sleep(ms) }) {
  const at = env.UPDATES_AT || '04:30'
  const [, hours, minutes] = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(at) ?? []
  if (!hours) console.error(`[updates] UPDATES_AT is "${at}", not a time like 04:30: no updates`)
  const on = !!hours && env.UPDATES !== 'off'
  const log = (text) => console.log(`[updates] ${redact(text)}`)
  let started = -Infinity, waiting = false

  /** What keeps these from being fine right now, or null. */
  function trouble(services, containers) {
    for (const service of services) {
      const c = containers.find((x) => x.service === service)
      if (!c) return `${service} has no container`
      if (c.state !== 'running') return `${service} is ${c.state}`
      if (c.health && c.health !== 'healthy') return `${service} is ${c.health}`
    }
    return null
  }

  /** null once they all ran for STEADY without a restart, or why they did not within LIMIT. */
  async function steady(services) {
    let why = null, since = null, before = null
    for (let passed = 0; passed <= LIMIT; passed += POLL) {
      await wait(POLL)
      let starts = null
      try {
        const containers = await docker.list()
        why = trouble(services, containers)
        starts = containers.filter((c) => services.includes(c.service)).map((c) => c.startedAt).join()
      } catch (error) { why = error.message }
      if (why) since = null
      else if (since === null || starts !== before) since = passed
      else if (passed - since >= STEADY) return null
      before = starts
    }
    return why ?? `${services[0]} keeps restarting`
  }

  /** False when the night has to stop: something is broken now, and more changes would only hide it. */
  async function update(service) {
    const together = service === 'gluetun' ? ['gluetun', 'qbittorrent', 'flaresolverr', 'mangarr', 'suwayomi'] : [service]
    const broken = trouble(together, await docker.list())
    if (broken) {
      log(`${service} left alone: ${broken}`) // stopped on purpose, or a Problem already
      return true
    }
    let result
    try { result = await docker.update(service) } catch (error) { result = { state: 'interrupted', error: error.message } }
    const { state, from, to } = result
    log(`${service}: ${state}${from === to ? '' : `, ${from} -> ${to}`}${result.error ? `: ${result.error}` : ''}`)
    if (state === 'unchanged' || state === 'skipped') return true

    let why = result.error, notBack = null
    if (state !== 'failed') { // then docker-control put the old one back itself
      why = (state === 'updated' && result.error) || await steady(together)
      if (!why) {
        if (state === 'updated') await tell({ service, from, to, ok: true })
        return true
      }
      log(`${service} does not work, rolling it back: ${why}`)
      await docker.rollback(service).then(log, (error) => { notBack = error.message })
    }
    notBack ??= await steady(together)
    log(notBack ? `${service} is not back: ${notBack}` : `${service} works again on the version before`)
    await tell({ service, from, to, ok: false, why: redact(why), notBack: notBack && redact(notBack) })
    return !notBack
  }

  return {
    /** Between UPDATES_AT and an hour later, once a night, and only with a fresh backup. */
    due(now = new Date()) {
      const late = (now.getHours() * 60 + now.getMinutes() - (Number(hours) * 60 + Number(minutes)) + 1440) % 1440
      if (!on || late * MINUTE >= WINDOW || now - started < 2 * WINDOW) return waiting = false
      let newest
      try { newest = backups(backupDir)[0]?.at } catch (error) { newest = undefined; if (!waiting) log(error.message) }
      if (newest && now - Date.parse(newest) < BACKUP_FRESH) return true
      if (!waiting) log('no backup from the last 3 hours, so nothing is updated until there is one')
      waiting = true
      return false
    },
    async run(now = new Date()) {
      started = now // also when it fails: one try a night. A restart of this container may repeat it, which changes nothing
      log('start')
      for (const service of ORDER) if (!(await update(service))) return log('stopped: the rest waits for tomorrow')
      log('done')
    },
  }
}
