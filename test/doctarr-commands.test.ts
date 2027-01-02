import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { apps, checkedPath } from '../scripts/doctarr/apps.mjs'
import { args, environment, settings } from '../scripts/doctarr/claude.mjs'
import { commands, REGIONS } from '../scripts/doctarr/commands.mjs'
import { containers } from '../scripts/doctarr/containers.mjs'
import { createBody, demux, docker, mayTouch, overSocket } from '../scripts/docker-control/docker.mjs'
import { control } from '../scripts/docker-control/server.mjs'
import { allowed } from '../scripts/doctarr/guard.mjs'
import { qbitConf, servarrConfig } from '../scripts/init.mjs'
import { redactor } from '../scripts/doctarr/redact.mjs'

const dir = mkdtempSync(join(tmpdir(), 'doctarr-'))
const servers: Server[] = []
after(() => { for (const s of servers) { s.closeAllConnections(); s.close() } rmSync(dir, { recursive: true }) })

type Call = { method: string; path: string; query: URLSearchParams; body: string }
async function serve(handle: (call: Call) => unknown, calls: Call[] = [], socket?: string): Promise<string> {
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (d) => (body += d)).on('end', () => {
      const url = new URL(req.url!, 'http://x')
      const call = { method: req.method!, path: url.pathname, query: url.searchParams, body }
      calls.push(call)
      const answer = handle(call)
      if (typeof answer === 'number') return res.writeHead(answer).end()
      res.end(typeof answer === 'string' ? answer : JSON.stringify(answer ?? null))
    })
  })
  return listen(server, socket)
}
async function listen(server: Server, socket?: string): Promise<string> {
  servers.push(server)
  await new Promise<void>((ok) => (socket ? server.listen(socket, ok) : server.listen(0, '127.0.0.1', ok)))
  if (socket) return socket
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}
const wait = () => Promise.resolve()

test('the guard passes one plain get or fix and nothing else', () => {
  const bash = (command: string) => allowed('Bash', { command })
  for (const ok of ['get problem', "get radarr '/queue?page=1&pageSize=5'", 'get radarr "/movie/5"', "fix config qbittorrent 'Session\\Port' 5000", "fix vpn 'CA Montreal'", 'fix grab 4 '])
    assert.equal(bash(ok), true, ok)
  for (const no of ['get', 'ls /', 'getx y', 'get a; ls', 'get a && ls', 'get a | sh', 'get a & ls', 'get $(ls)', 'get `ls`', 'get "$(ls)"', 'get "`ls`"', 'get "$HOME"', 'get $HOME', 'get a > /tmp/x', 'get a < /etc/passwd',
    'get a\nls', 'get a\rls', "get 'a\nls'", 'get *', 'get ~', 'get {a,b}', 'get a?b', 'get a#', 'get !!', ' get a', 'X=1 get a', '/bin/get a', 'get (a)', "get 'a", 'get "a\\"', 'get \\a', 'get a\tb', `get ${'a'.repeat(2000)}`])
    assert.equal(bash(no), false, no)
  assert.equal(allowed('Read', { command: 'get problem' }), false)
  assert.equal(allowed('Bash', {}), false)
})

test('Claude Code starts locked down, and without the apps\' keys', () => {
  const line = args({ model: 'haiku', resume: null }).join(' ')
  for (const part of ['--restricted', '--tools Bash ', '--permission-mode dontAsk', '--permission-prompts none', '--strict-mcp-config', '--disable-slash-commands']) assert.ok(line.includes(part), part)
  assert.doesNotMatch(line, /bypass(?!PermissionsMode)|dangerously|--mcp-config|allowedTools/)
  assert.equal(settings.hooks.PreToolUse[0]!.hooks[0]!.onFailure, 'block')
  assert.equal((settings.hooks.PreToolUse[0] as any).matcher, undefined, 'the guard sees every tool')
  const env = environment({ PATH: '/bin', RADARR_API_KEY: 'k', DOCTARR_TOKEN: 't', QBIT_PASSWORD: 'p', DOCKER_CONTROL_TOKEN: 'd', CLAUDE_CODE_OAUTH_TOKEN: 'o' }, '/state')
  assert.deepEqual(['RADARR_API_KEY', 'DOCTARR_TOKEN', 'QBIT_PASSWORD', 'DOCKER_CONTROL_TOKEN'].filter((k) => k in env), [])
})

test('no secret leaves get', () => {
  const redact = redactor(['s3cret/key', '', undefined, 'pw'])
  const hidden = (text: string, secret: string) => assert.ok(!redact(text).includes(secret), `${text} -> ${redact(text)}`)
  hidden('plain s3cret/key here', 's3cret')
  hidden('url?x=s3cret%2Fkey', 's3cret')
  hidden(JSON.stringify({ apiKey: 'abc123', nested: [{ password: 'hunter2' }] }), 'abc123')
  hidden(JSON.stringify({ nested: [{ web_ui_password: 'hunter2' }] }), 'hunter2')
  hidden(JSON.stringify({ fields: [{ name: 'passkey', value: 'zzz999' }] }), 'zzz999')
  hidden(JSON.stringify({ fields: [{ name: 'odd', privacy: 'password', value: 'zzz999' }] }), 'zzz999')
  hidden(JSON.stringify({ openvpn: { user: 'p1234567', password: 'x' } }), 'p1234567')
  hidden('GET /api?mode=x&apikey=abc123&y=1', 'abc123')
  hidden('http://arrmy:3000/api/hooks/arr?token=abc123', 'abc123')
  hidden('<ApiKey>abc123</ApiKey>', 'abc123')
  hidden('Authorization: Bearer abc.def-123456', 'abc.def')
  hidden('Cookie: SID=abc123; other=zzz', 'zzz')
  hidden('Set-Cookie: SID=abc123', 'abc123')
  hidden('WebUI\\Password_PBKDF2="@ByteArray(abc:def)"', 'abc:def')
  hidden('https://bob:hunter2@host/x', 'hunter2')
  hidden('TUNNEL eyJhIjoiYWJjZGVmZ2hpamtsbW5v', 'eyJhIjoi')
  hidden('https://t.example/0123456789abcdef0123456789abcdef/announce', '0123456789abcdef')
  hidden('{"settings":{"captcha_key":["abc123"],"pwd":{"a":"zzz999"},"pre-shared":5551234}}', 'abc123')
  hidden('{"settings":{"captcha_key":["abc123"],"pwd":{"a":"zzz999"},"x":{"preshared_key":5551234}}}', 'zzz999')
  hidden('{"x":{"preshared_key":5551234}}', '5551234')
  hidden('{"cookies":[{"domain":".t.example","name":"uid","value":"zzz999"}]}', 'zzz999')
  hidden('{"jar":[{"domain":".t.example","name":"uid","value":"zzz999"}]}', 'zzz999')
  hidden('[server]\npass = hunter2\n', 'hunter2')
  hidden('pwd=hunter2', 'hunter2')
  hidden('https://t.example/announce/abc123', 'abc123')
  hidden('https://t.example/rss.php?k=abc123&x=1', 'abc123')
  assert.equal(redact('The Passenger: 2012'), 'The Passenger: 2012')
  const started = Date.now()
  for (const long of ['a', 'token', 'a-', '<', 'pass ', '/announce', 'eyJ-', 'token="']) redact(long.repeat(200_000 / long.length))
  assert.ok(Date.now() - started < 3000, 'a very long word does not hang it')
  const kept = '{"title":"The Passenger","hash":"0123456789abcdef0123456789abcdef01234567","size":5}'
  assert.deepEqual(JSON.parse(redact(kept)), JSON.parse(kept))
})

test('get reads the apps and cannot change them', async () => {
  for (const no of ['queue', '//evil.net', '/../x', '/a/%2e%2e/b', '/a b', '/x#y', '/x\n', 'http://evil.net/', '/x@evil', '/a\\b']) assert.throws(() => checkedPath(no), /not an API path/, no)
  const calls: Call[] = []
  const url = await serve((c) => (c.path.endsWith('login') ? '' : { path: c.path }), calls)
  const { read } = apps({ RADARR_URL: url, SABNZBD_URL: url, PLEX_URL: url, ABS_URL: url, QBIT_URL: url, PROWLARR_URL: url })
  await read('radarr', '/queue?page=1')
  await read('prowlarr', '/health')
  await read('sabnzbd', '/?mode=queue')
  await read('plex', '/identity')
  await read('audiobookshelf', '/status')
  assert.deepEqual(calls.map((c) => `${c.method} ${c.path}`), ['GET /api/v3/queue', 'GET /api/v1/health', 'POST /api', 'GET /identity', 'GET /status'])
  calls.length = 0
  for (const [app, path] of [['plex', '/library/sections'], ['audiobookshelf', '/api/users'], ['sabnzbd', '/?mode=queue&name=delete&value=all'], ['sabnzbd', '/?mode=shutdown'], ['sabnzbd', '/?mode=queue&mode=shutdown'], ['toString', '/x'], ['arrmy', '/api/doctarr/job']])
    await assert.rejects(read(app!, path!), Error, `${app} ${path}`)
  // qBittorrent obeys these as GETs
  for (const path of ['/app/setPreferences?json=%7B%22up_limit%22:0%7D', '/transfer/setUploadLimit?limit=0', '/transfer/toggleSpeedLimitsMode', '/torrents/delete?hashes=all&deleteFiles=true', '/torrents/info/', '/torrents/Info', '/auth/logout'])
    await assert.rejects(read('qbittorrent', path), /only \/app\/version/, path)
  await assert.rejects(read('bazarr', '/system/settings'), /bazarr: only/)
  await assert.rejects(read('gluetun', '/v1/openvpn/portforwarded'), /gluetun: only/)
  assert.deepEqual(calls, [])
})

const container = (service: string, over: any = {}) => ({
  Id: `${service}`.padEnd(64, '0'), Name: `/arrmy-${service}-1`, Image: `sha256:${service}-old`,
  Config: { Hostname: `${service}`.padEnd(12, '0'), Image: `img/${service}:latest`, Env: ['A=1', 'SESSION_SECRET=very-secret-env'], ExposedPorts: { '80/tcp': {} }, Labels: { 'com.docker.compose.project': 'arrmy', 'com.docker.compose.service': service } },
  HostConfig: { Binds: [`/c/${service}:/config:rw`], NetworkMode: ['vpn-lock', 'qbittorrent', 'flaresolverr', 'mangarr', 'suwayomi'].includes(service) ? 'container:oldvpn' : 'arrmy_default', RestartPolicy: { Name: 'unless-stopped' } },
  NetworkSettings: { Networks: ['vpn-lock', 'qbittorrent', 'flaresolverr', 'mangarr', 'suwayomi'].includes(service) ? {} : { arrmy_default: { Aliases: [service, `${service}`.padEnd(12, '0')], IPAddress: '172.18.0.3' } } },
  State: { Status: 'running', Health: { Status: 'healthy' }, Running: true, ExitCode: 0, StartedAt: '2027-01-01T00:00:00Z' }, ...over,
})

const CONTROL = 'a-docker-control-token'
/** Enough of Docker to rename, create, remove and start, behind a real socket, docker-control and its client. */
async function fakeDocker(services: string[], broken = () => false) {
  const all = new Map<string, any>(services.map((s) => [`arrmy-${s}-1`, container(s)]))
  const calls: Call[] = []
  const socket = process.platform === 'win32' ? `\\\\.\\pipe\\doctarr-${process.pid}-${servers.length}` : join(dir, `docker-${servers.length}.sock`)
  await serve(({ method, path, query, body }) => {
    if (path === '/containers/create') {
      const made = JSON.parse(body)
      const { HostConfig, NetworkingConfig, ...Config } = made
      const service = Config.Labels['com.docker.compose.service']
      all.set(query.get('name')!, container(service, { Id: 'new' + service, Config, HostConfig, NetworkSettings: { Networks: NetworkingConfig.EndpointsConfig }, State: { Running: !broken(), ExitCode: 1 } }))
      return { Id: 'new' + service }
    }
    const [, name, action] = /^\/containers\/([^/]+)(?:\/(\w+))?$/.exec(path)!
    const c = all.get(name!)
    if (!c) return 404
    if (method === 'DELETE') all.delete(name!)
    if (action === 'json') return c
    if (action === 'logs') return 'started with very-secret-env and password=hunter2\n'
    if (action === 'rename') { all.delete(name!); all.set(query.get('name')!, c) }
    return ''
  }, calls, socket)
  const does = docker(overSocket(socket), { wait, records: join(dir, 'records') })
  const url = await listen(control(CONTROL, does))
  const writes = () => calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path.replace('/containers/', '')}`)
  return { url, all, writes, calls, docker: does, client: containers({ DOCKER_CONTROL_URL: url, DOCKER_CONTROL_TOKEN: CONTROL }) }
}

test('containers: only this stack\'s, never the Doctarr\'s own; Audiobookshelf only restarts and rolls back', async () => {
  for (const service of ['doctarr', 'docker-control', 'init', 'portainer', '../x', 'constructor', '']) assert.throws(() => mayTouch(service, 'restart'), /may touch/, service)
  for (const action of ['recreate', 'stop', 'start']) assert.throws(() => mayTouch('audiobookshelf', action), /protected/)
  for (const action of ['restart', 'rollback']) mayTouch('audiobookshelf', action)
  assert.throws(() => mayTouch('radarr', 'remove'), /Unknown action/)

  const fake = await fakeDocker(['radarr', 'sonarr'])
  fake.all.get('arrmy-sonarr-1').Config.Labels['com.docker.compose.project'] = 'other'
  await assert.rejects(fake.docker.restart('sonarr'), /not part of the arrmy stack/)
  await assert.rejects(fake.docker.restart('plex'), /no plex container/)
  await assert.rejects(fake.docker.logs('doctarr', 5), /No logs/)
  assert.deepEqual(await fake.docker.list(), [{ service: 'radarr', state: 'running', health: 'healthy', image: 'img/radarr:latest', startedAt: '2027-01-01T00:00:00Z' }])
  await assert.rejects(fake.docker.rollback('radarr'), /nothing to roll back to/)
  assert.deepEqual(fake.writes(), [])
})

test('recreate: the same settings, the old one back when it fails, and followers join the new VPN', async () => {
  const body = createBody(container('radarr'), {}) as any
  assert.deepEqual(body.HostConfig, container('radarr').HostConfig)
  assert.deepEqual([body.Image, body.Hostname, body.Env], ['img/radarr:latest', undefined, ['A=1', 'SESSION_SECRET=very-secret-env']])
  assert.deepEqual(body.NetworkingConfig.EndpointsConfig.arrmy_default.Aliases, ['radarr'])

  const fake = await fakeDocker(['gluetun', 'vpn-lock', 'qbittorrent', 'flaresolverr', 'mangarr', 'suwayomi'])
  await fake.docker.recreate('gluetun')
  assert.deepEqual([...fake.all.keys()].sort(), ['arrmy-flaresolverr-1', 'arrmy-gluetun-1', 'arrmy-mangarr-1', 'arrmy-qbittorrent-1', 'arrmy-suwayomi-1', 'arrmy-vpn-lock-1'])
  assert.equal(fake.all.get('arrmy-vpn-lock-1').HostConfig.NetworkMode, 'container:newgluetun', 'the gate reads the new firewall')
  const qbit = fake.all.get('arrmy-qbittorrent-1')
  assert.equal(qbit.HostConfig.NetworkMode, 'container:newgluetun')
  assert.equal(qbit.Config.ExposedPorts, undefined)

  const bad = await fakeDocker(['radarr'], () => true)
  await assert.rejects(bad.docker.recreate('radarr'), /The old container was put back/)
  assert.deepEqual([...bad.all.values()].map((c) => c.Id), [container('radarr').Id])

  const cut = await fakeDocker(['radarr'])
  cut.all.set('arrmy-radarr-1-old', cut.all.get('arrmy-radarr-1'))
  cut.all.delete('arrmy-radarr-1')
  await cut.docker.recover()
  assert.deepEqual([...cut.all.keys()], ['arrmy-radarr-1'])
})

test('docker-control: somebody hostile with the token still only gets its fixed list', async () => {
  const fake = await fakeDocker(['radarr', 'audiobookshelf', 'arrmy', 'backup'])
  fake.all.set('arrmy-doctarr-1', container('doctarr'))
  const before = structuredClone([...fake.all])
  const send = async (path: string, { method = 'POST', token = CONTROL, body = undefined as string | undefined } = {}) => {
    const answer = await fetch(fake.url + path, { method, body, headers: { Authorization: `Bearer ${token}` } })
    return { status: answer.status, text: await answer.text() }
  }
  const evil = JSON.stringify({ Image: 'alpine', HostConfig: { Privileged: true, Binds: ['/:/host'] } })
  for (const path of ['/create/backup', '/containers/create?name=arrmy-backup-1', '/containers/arrmy-backup-1/json', '/containers/json', '/delete/backup', '/remove/backup', '/inspect/arrmy', '/exec/arrmy', '/whileStopped/radarr', '/recover', '/constructor', '/toString/radarr', '/__proto__',
    '/restart', '/restart/doctarr', '/restart/docker-control', '/stop/doctarr', '/recreate/init', '/restart/portainer', '/logs/doctarr/5', '/logs/docker-control/5', '/restart/arrmy-radarr-1', '/restart/..%2f..%2finfo', '/restart/radarr?x=1', '/restart/radarr/1',
    '/recreate/audiobookshelf', '/stop/audiobookshelf', '/start/audiobookshelf', '/rollback/backup']) {
    const { status, text } = await send(path, { body: evil })
    assert.ok(status >= 400, `${path} -> ${status}`)
    assert.doesNotMatch(text, /very-secret-env/, path)
  }
  assert.deepEqual(fake.writes(), [])
  assert.deepEqual([...fake.all], before)

  // what a body says never reaches Docker: the new container is the old one's settings
  assert.equal((await send('/recreate/backup', { body: evil })).status, 200)
  const made = JSON.parse(fake.calls.find((c) => c.path === '/containers/create')!.body)
  assert.deepEqual([made.Image, made.HostConfig], ['img/backup:latest', container('backup').HostConfig])

  const list = await send('/list')
  assert.deepEqual(Object.keys(JSON.parse(list.text).result[0]), ['service', 'state', 'health', 'image', 'startedAt'])
  const logs = await send('/logs/arrmy/999')
  assert.match(logs.text, /started with \*\*\*/)
  assert.doesNotMatch(list.text + logs.text, /very-secret-env|hunter2/)
  assert.equal(fake.calls.findLast((c) => c.path.endsWith('/logs'))!.query.get('tail'), '500')

  const calls = fake.calls.length
  assert.equal((await send('/list', { token: `${CONTROL}x` })).status, 404)
  assert.equal((await send('/list', { method: 'GET' })).status, 404)
  assert.equal(fake.calls.length, calls)
  for (const token of ['', undefined, 'short']) {
    const closed = await listen(control(token, fake.docker))
    assert.equal((await fetch(`${closed}/list`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } })).status, 404, 'no proper token, no service')
  }
})

test('the compose file: one container has the socket, and the Doctarr gets only its folders', () => {
  const compose = readFileSync('docker-compose.yml', 'utf8').replaceAll('\r', '')
  const service = (name: string) => new RegExp(`^  ${name}:\n(?:(?:    .*)?\n)*`, 'm').exec(compose)![0]
  assert.equal(compose.match(/^ +- .*docker\.sock/gm)!.length, 1)
  assert.doesNotMatch(compose, /DOCKER_HOST|docker-proxy|privileged/)
  const control = service('docker-control')
  for (const part of ['cap_drop: [ALL]', 'no-new-privileges:true', 'read_only: true', 'networks: [docker-control]\n']) assert.ok(control.includes(part), part)
  assert.deepEqual(control.match(/^      - .*$/gm), ['      - /var/run/docker.sock:/var/run/docker.sock', ...(control.includes('docker-control-records:/records') ? ['      - docker-control-records:/records'] : [])])
  assert.deepEqual(control.match(/\$\{\w+/g), ['${DOCKER_CONTROL_TOKEN'])
  assert.doesNotMatch(control, /ports:|env_file/)
  assert.match(compose, /^  docker-control:\n    internal: true$/m)
  assert.equal(compose.match(/networks: .*docker-control/g)!.length, 2)
  assert.equal(compose.match(/DOCKER_CONTROL_TOKEN: /g)!.length, 2, 'Arrmy, which faces the internet, does not have it')

  const doctarr = service('doctarr')
  assert.deepEqual([...doctarr.matchAll(/- \$\{(\w+):\?\}([^:]*):/g)].map((m) => m[1]! + m[2]),
    [...['radarr', 'sonarr', 'lidarr', 'prowlarr', 'qbittorrent', 'bazarr', 'sabnzbd'].map((a) => `CONFIG_DIR/${a}`), 'BACKUP_DIR'])
  assert.match(doctarr, /\/backups:ro/)
  assert.doesNotMatch(doctarr, /DISCORD|ports:|DATA_DIR|SESSION_SECRET|ADMIN_/)
  const script = service('backup')
  assert.ok(script.indexOf('umask 077') > 0 && script.indexOf('umask 077') < script.indexOf('tar -czf'))
  assert.match(script, /chmod 600/)
})

test('Docker\'s framed logs are unpacked', () => {
  const frame = (stream: number, text: string) => { const head = Buffer.alloc(8); head[0] = stream; head.writeUInt32BE(text.length, 4); return Buffer.concat([head, Buffer.from(text)]) }
  assert.equal(demux(Buffer.concat([frame(1, 'one\n'), frame(2, 'two\n')])), 'one\ntwo\n')
  assert.equal(demux(Buffer.from('a plain terminal line')), 'a plain terminal line')
})

async function setup() {
  const calls: Call[] = [], asked: [string, any][] = []
  const prefs: Record<string, any> = { up_limit: 2097152, dht: false, listen_port: 5000 }
  const HASH = 'a'.repeat(40)
  const url = await serve(({ method, path, query, body }) => {
    if (path.endsWith('/auth/login')) return ''
    if (path.endsWith('/transfer/info')) return { connection_status: 'connected' }
    if (path.endsWith('/app/preferences')) return prefs
    if (path.endsWith('/torrents/info')) return query.get('hashes') === HASH ? [{ name: 'T', state: 'stalledDL', progress: 0.5 }] : []
    if (/\/(indexer|downloadclient)\/1$/.test(path) && method === 'GET') return { id: 1, name: 'I', enable: true, priority: 25, indexerUrls: ['https://a/', 'https://b/'], tags: [1, 2], fields: [{ name: 'baseUrl', value: 'https://a/' }, { name: 'host', value: 'gluetun' }, { name: 'apiKey', value: '********' }, { name: 'minimumSeeders', value: 1 }, { name: 'torrentBaseSettings.appMinimumSeeders' }, { name: 'seedCriteria.seedRatio' }, { name: 'removeYear', value: false }] }
    if (path.endsWith('/config/indexer') && method === 'GET') return { id: 1, minimumAge: 0, maximumSize: 0, retention: 0, rssSyncInterval: 30 }
    if (path === '/v1/vpn/settings' && method === 'GET') return { provider: { server_selection: { regions: ['CA Toronto'] } } }
    void body
    return method === 'PUT' ? {} : ''
  }, calls)
  const stack = mkdtempSync(join(dir, 'stack-'))
  mkdirSync(join(stack, 'radarr')); writeFileSync(join(stack, 'radarr/config.xml'), servarrConfig('k').replace('</Config>', '  <LogLevel>info</LogLevel>\n</Config>'))
  mkdirSync(join(stack, 'qbittorrent/qBittorrent'), { recursive: true }); writeFileSync(join(stack, 'qbittorrent/qBittorrent/qBittorrent.conf'), qbitConf('pw', Buffer.alloc(16)))
  const fake = await fakeDocker(['radarr', 'qbittorrent', 'flaresolverr', 'mangarr', 'suwayomi', 'gluetun', 'audiobookshelf'])
  const does = commands({
    apps: apps({ QBIT_URL: url, RADARR_URL: url, SONARR_URL: url, PROWLARR_URL: url, GLUETUN_URL: url }),
    docker: fake.client, stack, backupDir: dir, wait, ask: async (op: string, data: any) => { asked.push([op, data]); return 'ok' },
  })
  const writes = () => calls.filter((c) => c.method !== 'GET' && !c.path.endsWith('login')).map((c) => `${c.method} ${c.path} ${decodeURIComponent(c.body)}`)
  return { does, writes, asked, stack, fake, HASH, fix: (...words: string[]) => does.fix(words) }
}

test('queueing goes both ways: switched off to rule it out, and back on after', async () => {
  const { fix } = await setup()
  assert.match(await fix('setting', 'qbittorrent', 'queueing_enabled', 'true'), /-> true$/)
  assert.match(await fix('setting', 'qbittorrent', 'queueing_enabled', 'false'), /-> false$/)
  await fix('config', 'qbittorrent', 'Session\\QueueingSystemEnabled', 'true')
})

test('nothing can raise the upload cap', async () => {
  const { fix, does, writes, stack } = await setup()
  for (const path of ['/app/setPreferences?json={"up_limit":0}', '/transfer/setUploadLimit?limit=0', '/transfer/toggleSpeedLimitsMode', '/torrents/delete?hashes=all&deleteFiles=true'])
    await assert.rejects(does.get(['qbittorrent', path]), /only \/app\/version|not an API path/, path)
  for (const key of ['up_limit', 'alt_up_limit', 'scheduler_enabled', 'use_alt_speed_limits', 'limit_utp_rate', 'limit_lan_peers', 'limit_tcp_overhead', 'UP_LIMIT'])
    await assert.rejects(fix('setting', 'qbittorrent', key, '0'), /upload cap/, key)
  await assert.rejects(fix('setting', 'qbittorrent', '{"up_limit":0}', '0'), /upload cap/)
  await assert.rejects(fix('setting', 'qbittorrent', 'listen_port', '5000,"up_limit":0'), /not allowed/)
  for (const key of ['Session\\GlobalUPSpeedLimit', 'Session\\AlternativeGlobalUPSpeedLimit', 'Session\\UseAlternativeGlobalSpeedLimit'])
    await assert.rejects(fix('config', 'qbittorrent', key, '0'), /cannot be changed/, key)
  await assert.rejects(fix('config', 'qbittorrent', 'Session\\Port', '5000\nSession\\GlobalUPSpeedLimit=0'), /not allowed/)
  await assert.rejects(fix('torrent', 'setUploadLimit', 'a'.repeat(40)), /not a thing/)
  assert.deepEqual(writes(), [])
  assert.match(readFileSync(join(stack, 'qbittorrent/qBittorrent/qBittorrent.conf'), 'utf8'), /GlobalUPSpeedLimit=2048/)
})

test('fix checks its words', async () => {
  const { fix, does, writes, asked, HASH, fake } = await setup()
  const refused: [string[], RegExp][] = [
    [['restart', 'doctarr'], /may touch/], [['recreate', 'docker-control'], /may touch/], [['restart', 'portainer'], /may touch/], [['recreate', 'audiobookshelf'], /protected/],
    [['torrent', 'delete', HASH], /not a thing/], [['torrent', 'recheck', 'all'], /full hash/], [['torrent', 'recheck', 'b'.repeat(40)], /no torrent/],
    [['setting', 'radarr', 'config/host', '1', 'authenticationMethod', 'none'], /not a kind/], [['setting', 'radarr', 'downloadclient', '1', 'host', 'evil.net'], /cannot be changed/],
    [['setting', 'radarr', 'indexer', '1/../../config/host', 'enable', 'false'], /not a number/], [['setting', 'bazarr', 'indexer', '1', 'enable', 'false'], /not a app/],
    [['setting', 'radarr', 'indexer', '1', 'constructor', 'x'], /cannot be changed/], [['indexer', 'url', '1', 'https://evil.net/'], /not a known address/], [['indexer', 'delete', '1'], /not a thing/],
    [['vpn', 'Narnia'], /not a PIA region/], [['config', 'radarr', 'AuthenticationMethod', 'None'], /cannot be changed/], [['config', 'plex', 'x', 'y'], /No config file/], [['config', 'radarr', 'LogLevel', 'x</LogLevel>'], /not allowed/],
    [['update', 'radarr'], /Unknown/], [['record', 'radarr'], /Unknown/], [['grab', 'four'], /not a number/], [['delete-movie', '1'], /Unknown/], [['__proto__'], /Unknown/], [['ask-delete-movie', '1 OR 1'], /not a number/],
  ]
  for (const [words, why] of refused) await assert.rejects(fix(...words), why, words.join(' '))
  assert.deepEqual([writes(), fake.writes(), asked], [[], [], []])

  await fix('torrent', 'recheck', HASH)
  await fix('indexer', 'disable', '1')
  await fix('indexer', 'url', '1', 'https://b/')
  await fix('setting', 'radarr', 'indexer', '1', 'minimumSeeders', '3')
  await fix('setting', 'qbittorrent', 'dht', 'true')
  const done = writes()
  assert.equal(done[0], `POST /api/v2/torrents/recheck hashes=${HASH}`)
  assert.match(done[1]!, /^PUT \/api\/v1\/indexer\/1 .*"enable":false/)
  assert.match(done[2]!, /"baseUrl","value":"https:\/\/b\/"/)
  assert.match(done[3]!, /^PUT \/api\/v3\/indexer\/1 .*"minimumSeeders","value":3/)
  assert.equal(done[4], 'POST /api/v2/app/setPreferences json={"dht":true}')
  await fix('ask-delete-movie', '7')
  await fix('grab', '4')
  assert.deepEqual(asked, [['ask', { action: 'movie', target: '7' }], ['grab', { number: 4 }]])
  await assert.rejects(does.get(['nonsense']), /Unknown/)
})

test('fix setting: only listed keys the thing has, and the rest goes back as it was', async () => {
  const { fix, writes } = await setup()
  const refused: [string, RegExp][] = [
    ['radarr indexer 1 removeYear yes', /not allowed/], ['radarr indexer 1 minimumSeeders 100', /whole number from 0 to 99/], ['radarr indexer 1 minimumSeeders 08', /not allowed/], ['radarr indexer 1 priority 0', /not allowed/],
    ['radarr indexer 1 animeStandardFormatSearch true', /has no animeStandardFormatSearch\. These can be changed: enable, priority, minimumSeeders, removeYear$/],
    ['radarr config indexer rssSyncInterval 0', /from 10 to 120/], ['radarr config indexer maximumSize 5', /not allowed/], ['sonarr config indexer availabilityDelay 1', /has no availabilityDelay/],
    ['radarr config host minimumAge 1', /not a group/], ['radarr config mediamanagement recycleBin x', /cannot be changed/], ['radarr config indexer whitelistedHardcodedSubs x', /cannot be changed/],
    ['prowlarr config indexer minimumAge 1', /not a kind/], ['prowlarr downloadclient 1 enable true', /not a kind/], ['radarr indexer 1 up_limit 0', /upload cap/], ['prowlarr indexer 1 uploadSpeed 0', /upload cap/],
  ]
  for (const app of ['radarr', 'sonarr', 'prowlarr'])
    for (const key of ['tags', 'baseUrl', 'apiKey', 'cookie', 'username', 'password', 'host', 'port', 'redirect', 'authenticationMethod', 'seedCriteria.seedRatio', 'seedCriteria.seedTime', 'torrentBaseSettings.seedRatio', 'fields', 'id', '__proto__'])
      refused.push([`${app} indexer 1 ${key} 1`, /cannot be changed/])
  for (const [words, why] of refused) await assert.rejects(fix('setting', ...words.split(' ')), why, words)
  assert.deepEqual(writes(), [])

  assert.match(await fix('setting', 'radarr', 'indexer', '1', 'removeYear', 'true'), /removeYear: false -> true/)
  await fix('setting', 'prowlarr', 'indexer', '1', 'torrentBaseSettings.appMinimumSeeders', '2')
  await fix('setting', 'sonarr', 'config', 'indexer', 'rssSyncInterval', '15')
  await fix('indexer', 'sync')
  const indexer = (seeders: object, removeYear: boolean) => JSON.stringify({ id: 1, name: 'I', enable: true, priority: 25, indexerUrls: ['https://a/', 'https://b/'], tags: [1, 2], fields: [{ name: 'baseUrl', value: 'https://a/' }, { name: 'host', value: 'gluetun' }, { name: 'apiKey', value: '********' },
    { name: 'minimumSeeders', value: 1 }, { name: 'torrentBaseSettings.appMinimumSeeders', ...seeders }, { name: 'seedCriteria.seedRatio' }, { name: 'removeYear', value: removeYear }] })
  assert.deepEqual(writes(), [
    `PUT /api/v3/indexer/1 ${indexer({}, true)}`,
    `PUT /api/v1/indexer/1 ${indexer({ value: 2 }, false)}`,
    'PUT /api/v3/config/indexer/1 {"id":1,"minimumAge":0,"maximumSize":0,"retention":0,"rssSyncInterval":15}',
    'POST /api/v1/command {"name":"ApplicationIndexerSync"}',
  ])
})

test('the VPN moves, and what shares its network restarts', async () => {
  const { fix, writes, fake } = await setup()
  assert.match(await fix('vpn', 'CA Montreal'), /qBittorrent says: connected, port 5000/)
  assert.deepEqual(writes(), ['PUT /v1/vpn/settings {"provider":{"server_selection":{"regions":["CA Montreal"]}}}'])
  assert.deepEqual(fake.writes(), ['POST arrmy-qbittorrent-1/restart', 'POST arrmy-flaresolverr-1/restart', 'POST arrmy-mangarr-1/restart', 'POST arrmy-suwayomi-1/restart'])
  assert.ok(REGIONS.includes('CA Toronto'))
  await fix('vpn', 'CA Toronto')
  assert.deepEqual(writes().slice(1), ['PUT /v1/vpn/status {"status":"stopped"}', 'PUT /v1/vpn/status {"status":"running"}'], 'the same region reconnects')
})

test('a config file changes one known key, while the app is stopped', async () => {
  const { fix, stack, fake } = await setup()
  assert.match(await fix('config', 'radarr', 'LogLevel', 'debug'), /"info" -> "debug"/)
  const file = join(stack, 'radarr/config.xml')
  assert.match(readFileSync(file, 'utf8'), /<ApiKey>k<\/ApiKey>[^]*Forms[^]*<LogLevel>debug<\/LogLevel>/)
  assert.deepEqual(fake.writes(), ['POST arrmy-radarr-1/stop', 'POST arrmy-radarr-1/start'])
  await assert.rejects(fix('config', 'radarr', 'Port', '7878'), /exactly once/)
  await fix('config', 'qbittorrent', 'Session\\Interface', 'tun0')

  const outside = join(dir, 'outside'); mkdirSync(outside, { recursive: true }); cpSync(file, join(outside, 'config.xml'))
  try {
    rmSync(join(stack, 'qbittorrent/qBittorrent'), { recursive: true })
    symlinkSync(outside, join(stack, 'qbittorrent/qBittorrent'), 'junction')
    cpSync(file, join(outside, 'qBittorrent.conf'))
  } catch { return } // no right to make links here
  await assert.rejects(fix('config', 'qbittorrent', 'Session\\Interface', 'tun0'), /link out of its folder/)
})
