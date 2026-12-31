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
import { createBody, demux, docker, mayTouch } from '../scripts/doctarr/docker.mjs'
import { allowed } from '../scripts/doctarr/guard.mjs'
import { qbitConf, servarrConfig } from '../scripts/init.mjs'
import { redactor } from '../scripts/doctarr/redact.mjs'

const dir = mkdtempSync(join(tmpdir(), 'doctarr-'))
const servers: Server[] = []
after(() => { for (const s of servers) { s.closeAllConnections(); s.close() } rmSync(dir, { recursive: true }) })

type Call = { method: string; path: string; query: URLSearchParams; body: string }
async function serve(handle: (call: Call) => unknown, calls: Call[] = []): Promise<string> {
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
  servers.push(server)
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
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
  const env = environment({ PATH: '/bin', RADARR_API_KEY: 'k', DOCTARR_TOKEN: 't', QBIT_PASSWORD: 'p', DOCKER_HOST: 'd', CLAUDE_CODE_OAUTH_TOKEN: 'o' }, '/state')
  assert.deepEqual(['RADARR_API_KEY', 'DOCTARR_TOKEN', 'QBIT_PASSWORD', 'DOCKER_HOST'].filter((k) => k in env), [])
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
  assert.deepEqual(calls, [])
})

const container = (service: string, over: any = {}) => ({
  Id: `${service}`.padEnd(64, '0'), Name: `/arrmy-${service}-1`, Image: `sha256:${service}-old`,
  Config: { Hostname: `${service}`.padEnd(12, '0'), Image: `img/${service}:latest`, Env: ['A=1'], ExposedPorts: { '80/tcp': {} }, Labels: { 'com.docker.compose.project': 'arrmy', 'com.docker.compose.service': service } },
  HostConfig: { Binds: [`/c/${service}:/config:rw`], NetworkMode: ['qbittorrent', 'flaresolverr'].includes(service) ? 'container:oldvpn' : 'arrmy_default', RestartPolicy: { Name: 'unless-stopped' } },
  NetworkSettings: { Networks: ['qbittorrent', 'flaresolverr'].includes(service) ? {} : { arrmy_default: { Aliases: [service, `${service}`.padEnd(12, '0')], IPAddress: '172.18.0.3' } } },
  State: { Running: true, ExitCode: 0 }, ...over,
})

/** Enough of Docker to rename, create, remove and start. */
async function fakeDocker(services: string[], broken = () => false) {
  const all = new Map<string, any>(services.map((s) => [`arrmy-${s}-1`, container(s)]))
  const calls: Call[] = []
  const url = await serve(({ method, path, query, body }) => {
    if (path === '/containers/json') return [...all.values()].map((c) => ({ Names: [c.Name], Labels: c.Config.Labels, State: 'running', Status: 'Up 2 hours (healthy)', Image: c.Config.Image }))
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
    if (action === 'rename') { all.delete(name!); all.set(query.get('name')!, c) }
    return ''
  }, calls)
  const writes = () => calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path.replace('/containers/', '')}`)
  return { url: url.replace('http:', 'tcp:'), all, writes, calls, docker: docker(url.replace('http:', 'tcp:'), dir, { wait }) }
}

test('containers: only this stack\'s, never the Doctarr\'s own; Audiobookshelf only restarts and rolls back', async () => {
  for (const service of ['doctarr', 'docker-proxy', 'init', 'portainer', '../x', 'constructor', '']) assert.throws(() => mayTouch(service, 'restart'), /may touch/, service)
  assert.throws(() => mayTouch('audiobookshelf', 'recreate'), /protected/)
  for (const action of ['restart', 'rollback']) mayTouch('audiobookshelf', action)
  assert.throws(() => mayTouch('radarr', 'remove'), /Unknown action/)

  const fake = await fakeDocker(['radarr', 'sonarr'])
  fake.all.get('arrmy-sonarr-1').Config.Labels['com.docker.compose.project'] = 'other'
  await assert.rejects(fake.docker.restart('sonarr'), /not part of the arrmy stack/)
  await assert.rejects(fake.docker.restart('plex'), /no plex container/)
  await assert.rejects(fake.docker.logs('doctarr', 5), /No logs/)
  assert.deepEqual((await fake.docker.list()).map((c: any) => [c.service, c.health]), [['radarr', 'healthy']])
  await assert.rejects(fake.docker.rollback('radarr'), /nothing to roll back to/)
  assert.deepEqual(fake.writes(), [])
})

test('recreate: the same settings, the old one back when it fails, and followers join the new VPN', async () => {
  const body = createBody(container('radarr'), {}) as any
  assert.deepEqual(body.HostConfig, container('radarr').HostConfig)
  assert.deepEqual([body.Image, body.Hostname, body.Env], ['img/radarr:latest', undefined, ['A=1']])
  assert.deepEqual(body.NetworkingConfig.EndpointsConfig.arrmy_default.Aliases, ['radarr'])

  const fake = await fakeDocker(['gluetun', 'qbittorrent', 'flaresolverr'])
  await fake.docker.recreate('gluetun')
  assert.deepEqual([...fake.all.keys()].sort(), ['arrmy-flaresolverr-1', 'arrmy-gluetun-1', 'arrmy-qbittorrent-1'])
  const qbit = fake.all.get('arrmy-qbittorrent-1')
  assert.equal(qbit.HostConfig.NetworkMode, 'container:newgluetun')
  assert.equal(qbit.Config.ExposedPorts, undefined)

  let broken = true
  const bad = await fakeDocker(['radarr'], () => broken)
  await assert.rejects(bad.docker.recreate('radarr'), /The old container was put back/)
  assert.deepEqual([...bad.all.values()].map((c) => c.Id), [container('radarr').Id])
  // stage 2 records before an update; the rollback goes back to that image
  broken = false
  await bad.docker.record('radarr')
  bad.all.get('arrmy-radarr-1').Image = 'sha256:broken'
  await bad.docker.rollback('radarr')
  assert.equal(bad.all.get('arrmy-radarr-1').Config.Image, 'sha256:radarr-old')

  const cut = await fakeDocker(['radarr'])
  cut.all.set('arrmy-radarr-1-old', cut.all.get('arrmy-radarr-1'))
  cut.all.delete('arrmy-radarr-1')
  await cut.docker.recover()
  assert.deepEqual([...cut.all.keys()], ['arrmy-radarr-1'])
})

test('the socket proxy\'s list in the compose file lets exactly these calls through', async () => {
  const compose = readFileSync('docker-compose.yml', 'utf8')
  const rules = [...compose.matchAll(/^ +- -allow(GET|POST|DELETE|PUT|HEAD)=(.+?)\r?$/gm)].map(([, method, path]) => ({ method, path: new RegExp(`^${path}$`) }))
  const passes = (method: string, path: string) => rules.some((r) => r.method === method && r.path.test(path))
  const fake = await fakeDocker(['gluetun', 'qbittorrent', 'flaresolverr', 'radarr'])
  await fake.docker.list()
  await fake.docker.logs('radarr', 5)
  await fake.docker.restart('radarr')
  await fake.docker.recreate('gluetun')
  await fake.docker.recover()
  for (const c of fake.calls) assert.ok(passes(c.method, c.path), `${c.method} ${c.path}`)
  for (const [method, path] of [['POST', '/containers/arrmy-radarr-1/exec'], ['POST', '/exec/1/start'], ['POST', '/containers/arrmy-doctarr-1/restart'], ['POST', '/containers/arrmy-docker-proxy-1/stop'], ['POST', '/containers/portainer/stop'],
    ['DELETE', '/containers/portainer'], ['GET', '/containers/arrmy-radarr-1/archive'], ['PUT', '/containers/arrmy-radarr-1/archive'], ['POST', '/images/create'], ['POST', '/volumes/create'], ['GET', '/info'], ['POST', '/containers/arrmy-radarr-1/update'],
    ['DELETE', '/volumes/x'], ['GET', '/containers/portainer/json'], ['POST', '/v1.45/containers/arrmy-radarr-1/restart']])
    assert.equal(passes(method!, path!), false, `${method} ${path}`)
  assert.match(compose, /-allowbindmountfrom=\$\{CONFIG_DIR:\?\},\$\{DATA_DIR:\?\},\$\{BACKUP_DIR:\?\}/)
  assert.equal(compose.match(/^ +- \/var\/run\/docker\.sock:/gm)!.length, 1, 'one container has the socket')
  const doctarr = compose.slice(compose.indexOf('\n  doctarr:'), compose.indexOf('\n  docker-proxy:'))
  assert.deepEqual([...doctarr.matchAll(/- \$\{(\w+):\?\}([^:]*):/g)].map((m) => m[1] + m[2]),
    [...['radarr', 'sonarr', 'prowlarr', 'qbittorrent', 'bazarr', 'sabnzbd', 'gluetun'].map((a) => `CONFIG_DIR/${a}`), 'BACKUP_DIR'])
  assert.doesNotMatch(doctarr, /DISCORD|ports:|DATA_DIR|SESSION_SECRET|ADMIN_/)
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
    if (/\/(indexer|downloadclient)\/1$/.test(path) && method === 'GET') return { id: 1, name: 'I', enable: true, priority: 25, indexerUrls: ['https://a/', 'https://b/'], fields: [{ name: 'baseUrl', value: 'https://a/' }, { name: 'host', value: 'gluetun' }, { name: 'minimumSeeders', value: 1 }] }
    if (path === '/v1/vpn/settings' && method === 'GET') return { provider: { server_selection: { regions: ['CA Toronto'] } } }
    void body
    return method === 'PUT' ? {} : ''
  }, calls)
  const stack = mkdtempSync(join(dir, 'stack-'))
  mkdirSync(join(stack, 'radarr')); writeFileSync(join(stack, 'radarr/config.xml'), servarrConfig('k').replace('</Config>', '  <LogLevel>info</LogLevel>\n</Config>'))
  mkdirSync(join(stack, 'qbittorrent/qBittorrent'), { recursive: true }); writeFileSync(join(stack, 'qbittorrent/qBittorrent/qBittorrent.conf'), qbitConf('pw', Buffer.alloc(16)))
  const fake = await fakeDocker(['radarr', 'qbittorrent', 'flaresolverr', 'gluetun', 'audiobookshelf'])
  const does = commands({
    apps: apps({ QBIT_URL: url, RADARR_URL: url, SONARR_URL: url, PROWLARR_URL: url, GLUETUN_URL: url }),
    docker: fake.docker, stack, backupDir: dir, wait, ask: async (op: string, data: any) => { asked.push([op, data]); return 'ok' },
  })
  const writes = () => calls.filter((c) => c.method !== 'GET' && !c.path.endsWith('login')).map((c) => `${c.method} ${c.path} ${decodeURIComponent(c.body)}`)
  return { does, writes, asked, stack, fake, HASH, fix: (...words: string[]) => does.fix(words) }
}

test('nothing can raise the upload cap', async () => {
  const { fix, writes, stack } = await setup()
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
    [['restart', 'doctarr'], /may touch/], [['recreate', 'docker-proxy'], /may touch/], [['restart', 'portainer'], /may touch/], [['recreate', 'audiobookshelf'], /protected/],
    [['torrent', 'delete', HASH], /not a thing/], [['torrent', 'recheck', 'all'], /full hash/], [['torrent', 'recheck', 'b'.repeat(40)], /no torrent/],
    [['setting', 'radarr', 'config/host', '1', 'authenticationMethod', 'none'], /not a kind/], [['setting', 'radarr', 'downloadclient', '1', 'host', 'evil.net'], /cannot be changed/],
    [['setting', 'radarr', 'indexer', '1/../../config/host', 'enable', 'false'], /not a number/], [['setting', 'prowlarr', 'indexer', '1', 'enable', 'false'], /not a app/],
    [['setting', 'radarr', 'indexer', '1', 'constructor', 'x'], /cannot be changed/], [['indexer', 'url', '1', 'https://evil.net/'], /not a known address/], [['indexer', 'delete', '1'], /not a thing/],
    [['vpn', 'Narnia'], /not a PIA region/], [['config', 'radarr', 'AuthenticationMethod', 'None'], /cannot be changed/], [['config', 'plex', 'x', 'y'], /No config file/], [['config', 'radarr', 'LogLevel', 'x</LogLevel>'], /not allowed/],
    [['grab', 'four'], /not a number/], [['delete-movie', '1'], /Unknown/], [['__proto__'], /Unknown/], [['ask-delete-movie', '1 OR 1'], /not a number/],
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

test('the VPN moves, and what shares its network restarts', async () => {
  const { fix, writes, fake } = await setup()
  assert.match(await fix('vpn', 'CA Montreal'), /qBittorrent says: connected, port 5000/)
  assert.deepEqual(writes(), ['PUT /v1/vpn/settings {"provider":{"server_selection":{"regions":["CA Montreal"]}}}'])
  assert.deepEqual(fake.writes(), ['POST arrmy-qbittorrent-1/restart', 'POST arrmy-flaresolverr-1/restart'])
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
