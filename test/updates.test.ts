// The nightly updates against a Docker that knows images, names and a registry, through the real docker-control and its client.
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { docker, mayTouch, ownConfig } from '../scripts/docker-control/docker.mjs'
import { control } from '../scripts/docker-control/server.mjs'
import { containers } from '../scripts/doctarr/containers.mjs'
import { doctarr } from '../scripts/doctarr/server.mjs'
import { ORDER, updates } from '../scripts/doctarr/updates.mjs'

const dir = mkdtempSync(join(tmpdir(), 'updates-'))
const servers: Server[] = []
after(() => { for (const s of servers) { s.closeAllConnections(); s.close() } rmSync(dir, { recursive: true }) })
async function listen(server: Server) {
  servers.push(server)
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

const TOKEN = 'a-docker-control-token', IN_VPN = ['qbittorrent', 'flaresolverr', 'mangarr', 'suwayomi', 'vpn-lock']
const ref = (service: string) => `reg.io/x/${service}:latest`

/** images: what each id brings. registry and names: which id a name means there and here. crashes: ids that never start. */
function world(services: string[]) {
  const w = {
    images: {} as Record<string, any>, registry: {} as Record<string, string>, names: {} as Record<string, string>, all: new Map<string, any>(),
    crashes: new Set<string>(), flaps: new Set<string>(), pullError: '', calls: [] as string[], made: 0, records: mkdtempSync(join(dir, 'records-')),
  }
  const image = (service: string, version: number) => {
    const id = `sha256:${service}-${version}`
    w.images[id] = { Id: id, Config: { Env: ['PATH=/bin', `VERSION=${version}`], Cmd: [`run-${version}`], Entrypoint: ['/init'], Labels: { version: String(version) } } }
    return id
  }
  const make = (service: string, over: any) => ({
    Id: `${service}-${++w.made}`.padEnd(64, '0'), NetworkSettings: { Networks: {} }, State: { Status: 'running', Running: true, ExitCode: 0, StartedAt: `t${w.made}` }, ...over,
  })
  for (const s of services) {
    const id = image(s, 1)
    w.names[ref(s)] = w.registry[ref(s)] = id
    const { Env, ...rest } = w.images[id].Config
    w.all.set(`arrmy-${s}-1`, make(s, {
      Image: id, HostConfig: { Binds: [`/c/${s}:/config`], NetworkMode: IN_VPN.includes(s) ? 'container:gluetun-1' : 'arrmy_default' },
      Config: { ...rest, Image: ref(s), Env: ['SECRET=hidden', ...Env], Labels: { ...rest.Labels, 'com.docker.compose.project': 'arrmy', 'com.docker.compose.service': s, 'com.docker.compose.image': id } },
    }))
  }
  const send = async (method: string, path: string, body?: string) => {
    const url = new URL(path, 'http://docker'), q = url.searchParams
    if (method !== 'GET') w.calls.push(`${method} ${url.pathname}`)
    const say = (status: number, answer: unknown = '') => ({ status, body: Buffer.from(typeof answer === 'string' ? answer : JSON.stringify(answer)) })
    if (url.pathname === '/images/create') {
      const name = `${q.get('fromImage')}:${q.get('tag')}`
      if (w.pullError) return say(200, `{"status":"Pulling"}\r\n{"error":"${w.pullError}"}\r\n`)
      w.names[name] = w.registry[name]!
      return say(200, '{"status":"Pulling"}\r\n{"status":"Done"}\r\n')
    }
    const picture = /^\/images\/(.+?)(\/json|\/tag)?$/.exec(url.pathname)
    if (picture) {
      const found = w.images[picture[1]!] ?? w.images[w.names[picture[1]!]!]
      if (!found) return say(404)
      if (picture[2] === '/tag') { w.names[`${q.get('repo')}:${q.get('tag')}`] = found.Id; return say(201) }
      if (method === 'DELETE') { delete w.images[found.Id]; return say(200) }
      return say(200, { ...found, RepoTags: Object.keys(w.names).filter((n) => w.names[n] === found.Id) })
    }
    if (url.pathname === '/containers/create') {
      const { HostConfig, NetworkingConfig: _, Image, ...config } = JSON.parse(body!)
      const id = w.names[Image]!, from = w.images[id].Config, service = config.Labels['com.docker.compose.service'], down = w.crashes.has(id)
      w.all.set(q.get('name')!, make(service, {
        Image: id, HostConfig, State: { Status: down ? 'restarting' : 'running', Running: true, Restarting: down, ExitCode: 1, StartedAt: `t${w.made}` },
        Config: { ...from, ...config, Image, Env: [...config.Env, ...from.Env], Labels: { ...from.Labels, ...config.Labels } },
      }))
      return say(201)
    }
    const [, name, action] = /^\/containers\/([^/]+)(?:\/(\w+))?$/.exec(url.pathname)!
    const c = w.all.get(name!)
    if (!c) return say(404)
    if (method === 'DELETE') w.all.delete(name!)
    if (action === 'rename') { w.all.delete(name!); w.all.set(q.get('name')!, c) }
    if (action === 'json' && w.flaps.has(c.Image)) c.State.StartedAt += '+' // up whenever somebody looks, but a new start each time
    return say(200, action === 'json' ? c : '')
  }
  const wait = async () => {}
  const start = () => docker(send as any, { wait, records: w.records })
  return Object.assign(w, {
    start, image, release: (s: string, version = 2) => (w.registry[ref(s)] = image(s, version)),
    runs: (s: string) => w.all.get(`arrmy-${s}-1`)?.Image, reset: () => { w.calls = [] }, wait,
  })
}
/** One night, with everything but Docker and Arrmy real. */
async function night(w: ReturnType<typeof world>) {
  const url = await listen(control(TOKEN, w.start())), told: any[] = []
  await updates({ env: {}, docker: containers({ DOCKER_CONTROL_URL: url, DOCKER_CONTROL_TOKEN: TOKEN }), tell: async (d: any) => { told.push(d) }, backupDir: dir, redact: (t: string) => t, wait: w.wait }).run()
  return told
}

test('the same image: nothing is touched', async () => {
  const w = world(ORDER)
  assert.deepEqual(await night(w), [])
  assert.deepEqual([...new Set(w.calls)], ['POST /images/create'])
  assert.equal(w.calls.length, ORDER.length)
  w.pullError = 'toomanyrequests'
  w.release('radarr')
  assert.deepEqual(await night(w), [], 'a pull that fails changes nothing and is no Problem')
  assert.equal(w.runs('radarr'), 'sha256:radarr-1')
})

test('a new image that works stays, with its own command and environment, and only the one before it is kept', async () => {
  const w = world(['radarr', 'cloudflared'])
  w.release('radarr')
  assert.deepEqual(await night(w), [{ service: 'radarr', from: 'sha256:radarr-1', to: 'sha256:radarr-2', ok: true }])
  const { Config, HostConfig } = w.all.get('arrmy-radarr-1')
  assert.deepEqual(Config.Env, ['SECRET=hidden', 'PATH=/bin', 'VERSION=2'])
  assert.deepEqual([Config.Cmd, Config.Labels.version, Config.Image, HostConfig.Binds], [['run-2'], '2', ref('radarr'), ['/c/radarr:/config']])
  assert.equal(Config.Labels['com.docker.compose.image'], 'sha256:radarr-2', 'or the next release would make the container again')
  assert.ok(w.images['sha256:radarr-1'], 'kept for a rollback')
  assert.doesNotMatch(readdirSync(w.records).map((f) => readFileSync(join(w.records, f), 'utf8')).join(), /hidden/, 'no passwords on the disk')
  w.release('radarr', 3)
  await night(w)
  assert.deepEqual(Object.keys(w.images).filter((i) => i.includes('radarr')), ['sha256:radarr-2', 'sha256:radarr-3'])
})

test('what the stack set itself survives a new image', () => {
  const image = { Env: ['A=1'], Entrypoint: ['/i'], Cmd: ['c'], ExposedPorts: { '80/tcp': {}, '81/tcp': {} }, Healthcheck: { Test: ['CMD', 'old'], Interval: 5 }, WorkingDir: '/app' }
  const mine = { ...image, Env: ['A=2'], Cmd: ['mine'], Healthcheck: { ...image.Healthcheck, StartPeriod: 120 } }
  assert.deepEqual(ownConfig(mine, image, { '80/tcp': [] }), { Env: ['A=2'], Cmd: ['mine'], Labels: {}, Volumes: {}, ExposedPorts: { '80/tcp': {} }, Healthcheck: { StartPeriod: 120 } })
  assert.deepEqual(ownConfig({ Entrypoint: ['sh'], Cmd: ['c'] }, image).Cmd, ['c'], 'with its own entrypoint it keeps its command')
})

test('an image that does not stay up is undone, reported, and skipped until there is another', async () => {
  for (const how of ['crashes', 'flaps'] as const) { // seen by docker-control within seconds, or only by the longer watch
    const w = world(['radarr', 'sonarr'])
    w[how].add(w.release('radarr'))
    w.release('sonarr')
    const [radarr, sonarr] = await night(w)
    assert.deepEqual([radarr.service, radarr.from, radarr.to, radarr.ok, radarr.notBack], ['radarr', 'sha256:radarr-1', 'sha256:radarr-2', false, null], how)
    assert.match(radarr.why, /does not stay up|keeps restarting/)
    assert.equal(sonarr.ok, true, 'the others go on')
    assert.deepEqual([w.runs('radarr'), w.names[ref('radarr')]], ['sha256:radarr-1', 'sha256:radarr-1'], 'the name means the old one again')
    assert.deepEqual(w.all.get('arrmy-radarr-1').Config.Cmd, ['run-1'])

    w.reset()
    assert.deepEqual(await night(w), [])
    assert.ok(!w.calls.some((c) => c.startsWith('POST /containers')), 'the next night leaves it alone')
    assert.equal(w.names[ref('radarr')], 'sha256:radarr-1')
    w.release('radarr', 3)
    assert.equal((await night(w))[0].ok, true)
    assert.equal(w.runs('radarr'), 'sha256:radarr-3')
  }
})

test('when the version before does not start either, it is reported so and the night ends', async () => {
  const w = world(['radarr', 'sonarr'])
  w.release('sonarr')
  w.flaps.add(w.release('radarr')).add('sha256:radarr-1')
  const told = await night(w)
  assert.deepEqual(told.map((t) => [t.service, t.ok, !!t.notBack]), [['radarr', false, true]])
  assert.equal(w.runs('sonarr'), 'sha256:sonarr-1')
})

test('a rollback works after docker-control restarted, also for the older record operation', async () => {
  const w = world(['radarr'])
  w.release('radarr')
  await w.start().update('radarr')
  assert.match(await w.start().rollback('radarr'), /^Rolled radarr back/)
  assert.equal(w.runs('radarr'), 'sha256:radarr-1')
  await assert.rejects(w.start().rollback('radarr'), /nothing to roll back to/)
  assert.equal((await w.start().update('radarr')).state, 'skipped', 'whoever rolled it back')

  await w.start().record('radarr')
  await assert.rejects(w.start().rollback('radarr'), /already runs/)

  // cut off between create and start
  w.all.set('arrmy-radarr-1-old', w.all.get('arrmy-radarr-1'))
  w.all.set('arrmy-radarr-1', { ...w.all.get('arrmy-radarr-1'), Image: 'sha256:radarr-2', State: { Status: 'created', Running: false } })
  await w.start().recover()
  assert.deepEqual([...w.all.keys(), w.runs('radarr')], ['arrmy-radarr-1', 'sha256:radarr-1'])
})

test('the VPN takes what lives in its network along, in both directions', async () => {
  const w = world(['gluetun', ...IN_VPN])
  w.release('gluetun')
  const check = (version: number) => {
    const vpn = w.all.get('arrmy-gluetun-1')
    assert.equal(vpn.Image, `sha256:gluetun-${version}`)
    for (const s of IN_VPN) assert.equal(w.all.get(`arrmy-${s}-1`).HostConfig.NetworkMode, `container:${vpn.Id}`, s)
  }
  await night(w)
  check(2)
  w.flaps.add(w.release('gluetun', 3))
  assert.equal((await night(w))[0].notBack, null)
  check(2)
  // docker-control itself puts it back: the same container, but a new network
  w.crashes.add(w.release('gluetun', 4))
  w.reset()
  await night(w)
  for (const s of IN_VPN) assert.ok(w.calls.includes(`POST /containers/arrmy-${s}-1/restart`), s)
})

test('docker-control refuses Audiobookshelf, Arrmy\'s own services and strangers, and nobody can name an image', async () => {
  const own = ['audiobookshelf', 'arrmy', 'filer', 'init', 'doctarr', 'docker-control']
  for (const s of own) assert.throws(() => mayTouch(s, 'update'), /never updated here/, s)
  assert.ok(!ORDER.some((s) => own.includes(s)))
  assert.equal(ORDER.at(-1), 'cloudflared')

  const w = world([...own, 'radarr'])
  for (const s of own) w.release(s)
  const url = await listen(control(TOKEN, w.start()))
  const send = async (path: string, body?: string) => { const r = await fetch(url + path, { method: 'POST', body, headers: { Authorization: `Bearer ${TOKEN}` } }); return { status: r.status, ...(await r.json()) as any } }
  for (const path of [...own.map((s) => `/update/${s}`), '/update', '/update/portainer', '/update/radarr/2', '/update/radarr:evil', '/update/radarr/evil', '/update/radarr?tag=evil', '/update/radarr%2fevil', '/pull/radarr', '/tag/radarr', '/clean/radarr'])
    assert.ok((await send(path, '{"image":"evil"}')).status >= 400, path)
  assert.deepEqual(w.calls, [])
  assert.deepEqual((await send('/update/radarr', '{"image":"evil","tag":"evil"}')).result, { state: 'unchanged', from: 'sha256:radarr-1', to: 'sha256:radarr-1' })
  assert.deepEqual(w.calls, ['POST /images/create'])
  w.all.get('arrmy-radarr-1').Config.Image = `reg.io/x/radarr@sha256:${'a'.repeat(64)}`
  assert.match((await send('/update/radarr')).error, /pinned/)
})

test('an app that is stopped stays stopped', async () => {
  const w = world(['sabnzbd'])
  w.release('sabnzbd')
  Object.assign(w.all.get('arrmy-sabnzbd-1').State, { Status: 'exited', Running: false })
  assert.deepEqual([await night(w), w.calls], [[], []])
})

const backup = (at: Date | null) => {
  const backupDir = mkdtempSync(join(dir, 'backups-'))
  if (at) { const file = join(backupDir, 'arrmy-x.tar.gz'); writeFileSync(file, ''); utimesSync(file, at, at) }
  return backupDir
}
const clock = (time: string) => new Date(`2027-01-02T${time}:00`)

test('only within the hour after UPDATES_AT, once a night, with a fresh backup', async () => {
  const make = (env: object, backupDir: string) => updates({ env, docker: { list: async () => [] }, tell: async () => {}, backupDir, redact: (t: string) => t, wait: async () => {} })
  const u = make({}, backup(clock('04:01')))
  assert.deepEqual(['04:29', '04:30', '05:29', '05:30', '16:30'].map((t) => u.due(clock(t))), [false, true, true, false, false])
  await u.run(clock('04:30'))
  assert.equal(u.due(clock('04:50')), false)
  assert.equal(make({ UPDATES: 'off' }, backup(clock('04:01'))).due(clock('04:30')), false)
  assert.equal(make({ UPDATES_AT: '4:30 am' }, backup(clock('04:01'))).due(clock('04:30')), false)
  assert.equal(make({ UPDATES_AT: '04:01' }, backup(clock('04:01'))).due(clock('04:02')), true)
  for (const at of [null, clock('01:00')]) assert.equal(make({}, backup(at)).due(clock('04:30')), false, 'no fresh backup, no updates')
})

test('an investigation, the updates and a second night never overlap', async () => {
  const w = world(['radarr'])
  w.release('radarr')
  const asked: string[] = [], reports: any[] = []
  let answer = () => {}
  const arrmy = await listen(createServer((req, res) => {
    let body = ''
    req.on('data', (d) => (body += d)).on('end', () => {
      const op = req.url!.split('/').at(-1)!
      asked.push(op)
      if (op === 'report') reports.push(JSON.parse(body))
      const done = () => res.end('{"result":null}')
      if (op === 'job') answer = done
      else done()
    })
  }))
  let go = () => {}
  const gate = new Promise<void>((ok) => (go = ok))
  const url = await listen(control(TOKEN, w.start()))
  const env = { ARRMY_URL: arrmy, DOCTARR_TOKEN: 'x', DOCKER_CONTROL_URL: url, DOCKER_CONTROL_TOKEN: TOKEN }
  const d = doctarr(env, { backupDir: backup(clock('04:01')), wait: () => gate } as any)
  const at = clock('04:30')

  const job = d.next(clock('04:00'))
  assert.equal(await d.next(at), false, 'the updates wait for the job')
  assert.deepEqual(w.calls, [])
  while (!asked.includes('job')) await new Promise((ok) => setTimeout(ok, 5))
  answer()
  assert.equal(await job, false)

  asked.length = 0
  const first = d.next(at)
  assert.deepEqual([await d.next(at), await d.next(at)], [false, false], 'no second run and no job meanwhile')
  go()
  assert.equal(await first, true)
  assert.deepEqual(asked, ['report', 'update'])
  assert.equal(reports[0].updating, true)
  assert.equal(w.calls.filter((c) => c === 'POST /images/create').length, 1)
})
