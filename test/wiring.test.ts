import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { hookToken } from '../src/lib/apps/hookToken.ts'
import { db } from '../src/lib/db.ts'
import { kapowarr } from '../src/lib/wiring/kapowarr.ts'
import { lidarr } from '../src/lib/wiring/lidarr.ts'
import { mangarr } from '../src/lib/wiring/mangarr.ts'
import { SITES, STORE, suwayomi } from '../src/lib/wiring/suwayomi.ts'
import { arrLogin, sabnzbd } from '../src/lib/wiring/logins.ts'
import { mediaArr } from '../src/lib/wiring/mediaarr.ts'
import { indexers, wanted, type Indexer } from '../src/lib/wiring/prowlarr.ts'
import { qbittorrent } from '../src/lib/wiring/qbittorrent.ts'
import { runSteps } from '../src/lib/wiring/run.ts'
import { setSetting } from '../src/lib/wiring/settings.ts'
import { wiringStatus } from '../src/lib/wiring/status.ts'

const dir = mkdtempSync(join(tmpdir(), 'arrmy-'))
Object.assign(process.env, {
  ARRMY_DB: join(dir, 'arrmy.db'), SESSION_SECRET: 's', ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'pw',
  QBIT_PASSWORD: 'qpw', RADARR_API_KEY: 'rk', LIDARR_API_KEY: 'lk', SABNZBD_API_KEY: 'sk',
  KAPOWARR_API_KEY: 'kk', COMICVINE_API_KEY: 'cv',
})
const servers: Server[] = []
after(() => {
  for (const s of servers) s.close()
  db().close()
  rmSync(dir, { recursive: true })
})

type Call = { method: string; path: string; query: string; body: string }
async function serve(handle: (call: Call) => unknown, calls: Call[]): Promise<string> {
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (d) => (body += d))
    req.on('end', () => {
      const url = new URL(req.url!, 'http://x')
      const call = { method: req.method!, path: url.pathname, query: url.search, body }
      calls.push(call)
      res.setHeader('Set-Cookie', 'QBT_SID_8080=abc; path=/')
      res.end(JSON.stringify(handle(call) ?? null))
    })
  })
  servers.push(server)
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

test('qBittorrent: the upload cap is only ever lowered to 2 MB/s, localhost needs the login, and a second run writes nothing', async () => {
  const calls: Call[] = []
  let prefs: Record<string, unknown> = {}
  let categories: Record<string, { savePath: string }> = {}
  process.env.QBIT_URL = await serve(({ path, body }) => {
    const form = new URLSearchParams(body)
    if (path === '/api/v2/app/preferences') return prefs
    if (path === '/api/v2/app/setPreferences') Object.assign(prefs, JSON.parse(form.get('json')!))
    if (path === '/api/v2/torrents/categories') return categories
    if (path.endsWith('Category')) categories[form.get('category')!] = { savePath: form.get('savePath')! }
    return ''
  }, calls)
  const writes = () => calls.filter((c) => c.method === 'POST' && !c.path.includes('auth'))

  const MB = 1024 * 1024
  for (const [before, expected] of [[0, 2 * MB], [MB, MB], [5 * MB, 2 * MB]] as const) {
    prefs = { up_limit: before, alt_up_limit: before, bypass_local_auth: true, bypass_auth_subnet_whitelist_enabled: true }
    await qbittorrent()
    assert.deepEqual([prefs.up_limit, prefs.alt_up_limit], [expected, expected], `from ${before}`)
  }
  assert.equal(prefs.max_ratio_enabled, false)
  assert.deepEqual([prefs.bypass_local_auth, prefs.bypass_auth_subnet_whitelist_enabled], [false, false])
  assert.equal(prefs.auto_tmm_enabled, true)
  assert.deepEqual([prefs.excluded_file_names_enabled, prefs.excluded_file_names], [true, '*.lnk\n*.scr\n*.arj'])
  prefs.excluded_file_names = '*.exe\n*.scr'
  await qbittorrent()
  assert.equal(prefs.excluded_file_names, '*.exe\n*.scr\n*.lnk\n*.arj', "the Admin's own stay")
  assert.deepEqual(categories, { manga: { savePath: '/data/torrents/manga' }, movies: { savePath: '/data/torrents/movies' }, tv: { savePath: '/data/torrents/tv' }, books: { savePath: '/data/torrents/books' }, music: { savePath: '/data/torrents/music' } })
  // an older books category keeps its folder: changing it would move the torrents seeding there
  categories.books = { savePath: '/data/torrents/ebooks' }
  await qbittorrent()
  assert.equal(categories.books.savePath, '/data/torrents/ebooks')
  calls.length = 0
  await qbittorrent()
  assert.deepEqual(writes(), [])
})

/** Enough of Radarr: settings objects, lists that take POST and PUT, and schemas. Secrets come back masked. */
function fakeRadarr(otherSchemas: Record<string, unknown> = {}) {
  const single: Record<string, any> = {
    '/config/host': { id: 1, username: '', password: 'hashed', authenticationMethod: 'none', authenticationRequired: 'enabled' },
    '/config/mediamanagement': { id: 1, copyUsingHardlinks: false, downloadPropersAndRepacks: 'preferAndUpgrade' },
    '/config/naming': { id: 1, renameMovies: false },
    '/config/indexer': { id: 1, maximumSize: 0 },
    '/config/downloadclient': { id: 1, enableCompletedDownloadHandling: true, autoRedownloadFailed: true, autoRedownloadFailedFromInteractiveSearch: true },
  }
  const lists: Record<string, any[]> = {
    '/rootfolder': [], '/customformat': [], '/qualityprofile': [], '/downloadclient': [], '/notification': [],
    '/delayprofile': [{ id: 1, tags: [], enableUsenet: true, enableTorrent: true, preferredProtocol: 'usenet' }],
    '/qualitydefinition': [{ id: 1, minSize: 0, maxSize: 100, preferredSize: 95 }],
    '/movie': [
      { id: 5, monitored: true, qualityProfileId: 1, hasFile: true },
      { id: 6, monitored: true, qualityProfileId: 1, hasFile: true },
    ],
    '/moviefile': [{ movieId: 5, customFormatScore: 1200 }, { movieId: 6, customFormatScore: 1400 }],
  }
  const fields = (...names: string[]) => names.map((name) => ({ name, value: null }))
  const schemas: Record<string, any> = {
    '/qualityprofile/schema': { items: [{ quality: { id: 3, name: 'WEBDL-1080p' }, items: [] }, { quality: { id: 4, name: 'HDTV-720p' }, items: [] }] },
    '/downloadclient/schema': ['QBittorrent', 'Sabnzbd'].map((implementation) => ({
      implementation, presets: [], fields: fields('host', 'port', 'useSsl', 'username', 'password', 'apiKey', 'movieCategory'),
    })),
    '/notification/schema': [{ implementation: 'Webhook', fields: fields('url', 'method') }],
    ...otherSchemas,
  }
  const masked = (x: any) =>
    x.fields && !x.specifications ? { ...x, fields: x.fields.map((f: any) => (['password', 'apiKey'].includes(f.name) && f.value ? { ...f, value: '********' } : f)) } : x
  return {
    single,
    lists,
    handle({ method, path, body }: Call) {
      const p = path.replace('/api/v3', '')
      const data = body ? JSON.parse(body) : undefined
      const [, parent, id] = /^(.*)\/(\d+)$/.exec(p) ?? []
      if (method === 'GET') return schemas[p] ?? single[p] ?? lists[p]!.map(masked)
      if (p === '/qualitydefinition/update') return (lists['/qualitydefinition'] = data)
      if (p === '/command') return {}
      if (method === 'POST') {
        const made = { ...data, id: lists[p]!.length + 1 }
        lists[p]!.push(made)
        return made
      }
      if (single[parent!]) return (single[parent!] = data)
      const list = lists[parent!]!
      return (list[list.findIndex((x) => x.id === Number(id))] = data)
    },
  }
}

test('Radarr: folders, profile, clients, webhook and login are set once', async () => {
  const fake = fakeRadarr()
  const calls: Call[] = []
  process.env.RADARR_URL = await serve((c) => fake.handle(c), calls)
  const writes = () => calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`)

  await arrLogin('radarr')
  await mediaArr('radarr')
  const { lists, single } = fake
  assert.deepEqual([single['/config/host'].username, single['/config/host'].password, single['/config/host'].passwordConfirmation], ['admin', 'pw', 'pw'])
  assert.equal(single['/config/mediamanagement'].copyUsingHardlinks, true)
  assert.equal(single['/config/mediamanagement'].downloadPropersAndRepacks, 'doNotPrefer')
  assert.deepEqual(single['/config/downloadclient'], { id: 1, enableCompletedDownloadHandling: true, autoRedownloadFailed: false, autoRedownloadFailedFromInteractiveSearch: false })
  assert.deepEqual(lists['/rootfolder']!.map((r) => r.path), ['/data/media/movies'])
  assert.equal(lists['/qualitydefinition']![0].maxSize, null)
  assert.equal(lists['/customformat']!.length, 9)
  assert.equal(lists['/qualityprofile']![0].formatItems.length, 9)
  assert.deepEqual(lists['/downloadclient']!.map((d) => [d.implementation, d.enable]), [['QBittorrent', true], ['Sabnzbd', false]])
  assert.equal(lists['/delayprofile']![0].preferredProtocol, 'torrent')
  const [hook] = lists['/notification']!
  assert.equal(hook.fields[0].value, `http://arrmy:3000/api/hooks/arr?token=${hookToken()}`)
  assert.ok(hook.onGrab && hook.onDownload && hook.onManualInteractionRequired && hook.onHealthIssue)
  assert.equal(calls.find((c) => c.method === 'PUT' && c.path.endsWith('/notification/1'))?.query, '?forceSave=true')
  assert.match(calls.find((c) => c.path.endsWith('/command'))!.body, /"movieIds":\[5\]/)

  calls.length = 0
  await arrLogin('radarr')
  await mediaArr('radarr')
  assert.deepEqual(writes(), [])

  setSetting('usenet.enabled', '1')
  await mediaArr('radarr')
  assert.equal(lists['/downloadclient']![1].enable, true)
  assert.equal(lists['/delayprofile']![0].preferredProtocol, 'usenet')
  assert.deepEqual(writes(), ['PUT /api/v3/downloadclient/2', 'PUT /api/v3/delayprofile/1'])

  process.env.ADMIN_PASSWORD = 'new'
  calls.length = 0
  await arrLogin('radarr')
  assert.deepEqual(writes(), ['PUT /api/v3/config/host/1'])
})

test('Lidarr: lossless first, albums and EPs only, then nothing more to write', async () => {
  const names = ['Unknown', 'MP3-320', 'MP3-192', 'FLAC', 'ALAC', 'WAV']
  const types = (key: 'albumType' | 'releaseStatus', ...all: string[]) => all.map((name, id) => ({ [key]: { id, name }, allowed: false }))
  const fake = fakeRadarr({
    '/qualityprofile/schema': { items: names.map((name, id) => ({ quality: { id, name }, items: [] })) },
    '/metadataprofile/schema': {
      primaryAlbumTypes: types('albumType', 'Album', 'EP', 'Single'),
      secondaryAlbumTypes: types('albumType', 'Studio', 'Compilation', 'Live'),
      releaseStatuses: types('releaseStatus', 'Official', 'Bootleg'),
    },
    '/downloadclient/schema': ['QBittorrent', 'Sabnzbd'].map((implementation) => ({
      implementation, fields: ['host', 'port', 'useSsl', 'username', 'password', 'apiKey', 'musicCategory'].map((name) => ({ name, value: null })),
    })),
  })
  const { single, lists } = fake
  Object.assign(single, { '/config/naming': { id: 1, renameTracks: false }, '/config/metadataprovider': { id: 1, writeAudioTags: 'newFiles', scrubAudioTags: false } })
  Object.assign(lists, {
    '/metadataprofile': [],
    '/delayprofile': [{ id: 1, tags: [], items: [{ protocol: 'UsenetDownloadProtocol', allowed: true }, { protocol: 'TorrentDownloadProtocol', allowed: true }] }],
  })
  const calls: Call[] = []
  process.env.LIDARR_URL = await serve((c) => fake.handle({ ...c, path: c.path.replace('/api/v1', '/api/v3') }), calls)
  setSetting('usenet.enabled', '0')

  await lidarr()
  const [profile] = lists['/qualityprofile']!
  assert.deepEqual(profile.items.map((i: any) => [i.name ?? i.quality.name, i.allowed]),
    [['Unknown', false], ['WAV', false], ['MP3-192', true], ['MP3-320', true], ['Lossless', true]])
  assert.deepEqual(profile.items.at(-1).items.map((i: any) => i.quality.name), ['ALAC', 'FLAC'])
  assert.deepEqual([profile.upgradeAllowed, profile.cutoff], [true, profile.items.at(-1).id])
  const [metadata] = lists['/metadataprofile']!
  const allowed = (items: any[]) => items.filter((i) => i.allowed).map((i) => (i.albumType ?? i.releaseStatus).name)
  assert.deepEqual([allowed(metadata.primaryAlbumTypes), allowed(metadata.secondaryAlbumTypes), allowed(metadata.releaseStatuses)], [['Album', 'EP'], ['Studio'], ['Official']])
  const [root] = lists['/rootfolder']!
  assert.deepEqual([root.path, root.defaultQualityProfileId, root.defaultMetadataProfileId, root.defaultMonitorOption], ['/data/media/music', profile.id, metadata.id, 'none'])
  assert.equal(single['/config/naming'].renameTracks, true)
  assert.equal(single['/config/mediamanagement'].copyUsingHardlinks, true)
  assert.equal(single['/config/metadataprovider'].writeAudioTags, 'no')
  assert.equal(lists['/downloadclient']![0].fields.find((f: any) => f.name === 'musicCategory').value, 'music')
  assert.equal(lists['/delayprofile']![0].items[0].protocol, 'TorrentDownloadProtocol')
  assert.deepEqual(lists['/delayprofile']![0].items.map((i: any) => i.allowed), [true, false])
  const [hook] = lists['/notification']!
  assert.ok(hook.onGrab && hook.onReleaseImport && hook.onImportFailure && hook.onDownloadFailure && hook.onHealthIssue)

  calls.length = 0
  await lidarr()
  assert.deepEqual(calls.filter((c) => c.method !== 'GET'), [])
})

test('Mangarr: root folder, qBittorrent and Nyaa are set once, Prowlarr is disconnected, and a new password is given again', async () => {
  const settings: Record<string, string> = { qbittorrent_url: 'http://localhost:8080', qbittorrent_category: 'mangarr', qbittorrent_password: '' }
  const folders: { path: string }[] = []
  let given = '', prowlarr = { connected: true }
  const calls: Call[] = []
  process.env.MANGARR_URL = await serve(({ method, path, body }) => {
    const data = body ? JSON.parse(body) : undefined
    if (path === '/api/v1/rootfolders') {
      if (method === 'POST') folders.push(data)
      return folders
    }
    if (path === '/api/v1/settings') {
      if (method === 'PUT') {
        Object.assign(settings, data, { qbittorrent_password: '••••••••' }) // it answers masked
        given = data.qbittorrent_password
      }
      return settings
    }
    if (method === 'DELETE') prowlarr = { connected: false }
    return prowlarr
  }, calls)
  const writes = () => calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`)

  await mangarr()
  assert.deepEqual(writes(), ['POST /api/v1/rootfolders', 'PUT /api/v1/settings', 'DELETE /api/v1/prowlarr'])
  assert.equal(folders[0]!.path, '/data/media/comics/manga')
  assert.deepEqual([settings.qbittorrent_enabled, settings.qbittorrent_url, settings.qbittorrent_category, settings.downloads_dir, settings.import_mode, settings.source_nyaa_enabled, given], ['true', 'http://127.0.0.1:8080', 'manga', '/data/torrents', 'hardlink', 'true', 'qpw'])

  calls.length = 0
  await mangarr()
  assert.deepEqual(writes(), [])

  process.env.QBIT_PASSWORD = 'new'
  await mangarr()
  process.env.QBIT_PASSWORD = 'qpw'
  assert.deepEqual([writes(), given], [['PUT /api/v1/settings'], 'new'])
})

test('Suwayomi: connected through Mangarr, one store, the fixed sites once each, and what the Admin did is kept', async () => {
  const state = { state: 'missing', message: '', saved_address: false, stores: [] as { url: string }[], sites: [{ id: '1', pkg: 'the.admins.own', missing: false, checking: false, check: { result: 'broken' }, enabled: false }] as any[] }
  let given: any
  const calls: Call[] = []
  process.env.SUWAYOMI_PASSWORD = 'one'
  process.env.MANGARR_URL = await serve(({ method, path, body }) => {
    const data = body ? JSON.parse(body) : undefined
    if (method === 'PUT') Object.assign(state, { state: 'ready', saved_address: true }), (given = data)
    if (path.endsWith('/stores')) state.stores.push(data)
    if (path.endsWith('/sites')) {
      state.sites = state.sites.filter((s) => s.pkg !== data.pkg)
      state.sites.push({ id: data.pkg, pkg: data.pkg, missing: false, checking: false, check: { result: 'works' }, enabled: true })
    }
    return state
  }, calls)
  const writes = () => calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path.replace('/api/v1/suwayomi', '')}`)

  await suwayomi()
  assert.deepEqual(writes(), ['PUT /connection', 'POST /stores', ...SITES.map(() => 'POST /sites')])
  assert.deepEqual(given, { url: 'http://127.0.0.1:4567', auth: 'basic', username: 'admin', password: 'one' })
  assert.deepEqual(state.stores, [{ url: STORE }])

  // the Admin switched one of ours off
  state.sites.find((s) => s.pkg === SITES[0]).enabled = false
  calls.length = 0
  await suwayomi()
  assert.deepEqual(writes(), [])
  assert.equal(state.sites.length, SITES.length + 1)

  // its settings were lost, and one of ours fails its test: that one is tested again, once a day
  Object.assign(state.sites.find((s) => s.pkg === SITES[1]), { missing: true })
  Object.assign(state.sites.find((s) => s.pkg === SITES[2]), { id: '3', check: { result: 'cloudflare' } })
  await suwayomi()
  assert.deepEqual(writes(), ['POST /sites', 'POST /sites/3/check'])
  calls.length = 0
  await suwayomi()
  assert.deepEqual(writes(), [])

  process.env.SUWAYOMI_PASSWORD = 'two'
  await suwayomi()
  assert.deepEqual([writes(), given.password], [['PUT /connection'], 'two'])
  Object.assign(state, { state: 'unreachable', message: 'Suwayomi does not answer' })
  await assert.rejects(suwayomi(), /does not answer/)
})

test('Kapowarr: login, folders, naming, ComicVine key and GetComics are set once, and a new password again', async () => {
  let settings: Record<string, any> = { auth_username: '', auth_password: '', comicvine_api_key: '', download_folder: '/app/temp_downloads/', convert: false, format_preference: [] }
  const roots: { folder: string }[] = [], sources: Record<string, any>[] = []
  let given: Record<string, string> = {}
  const calls: Call[] = [], password = process.env.ADMIN_PASSWORD! // an earlier test may have changed it
  process.env.KAPOWARR_URL = await serve(({ method, path, body }) => {
    const data = body ? JSON.parse(body) : undefined
    const answer = (result: unknown) => ({ error: null, result })
    if (path === '/api/settings') {
      if (method === 'PUT') {
        if (data.auth_password) given = data
        // it answers the login masked, and keeps folders with a slash
        settings = { ...settings, ...data, ...(data.auth_password && { auth_username: '********', auth_password: '********' }), ...(data.download_folder && { download_folder: `${data.download_folder}/` }) }
      }
      return answer(settings)
    }
    if (path === '/api/rootfolder') {
      if (method === 'POST') roots.push({ folder: `${data.folder}/` })
      return answer(roots)
    }
    if (method === 'POST') sources.push(data)
    return answer(sources)
  }, calls)
  const writes = () => calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`)

  await kapowarr()
  assert.deepEqual(writes(), ['PUT /api/settings', 'PUT /api/settings', 'PUT /api/settings', 'POST /api/rootfolder', 'POST /api/indexers'])
  assert.ok(calls.every((c) => c.query === '?api_key=kk'))
  assert.deepEqual([given.auth_username, given.auth_password], ['admin', password])
  assert.deepEqual([settings.download_folder, settings.comicvine_api_key, settings.rename_downloaded_files, settings.convert, settings.format_preference], ['/data/torrents/kapowarr/', 'cv', true, true, ['cbz']])
  assert.equal(roots[0]!.folder, '/data/media/comics/comics/')
  assert.deepEqual([sources[0]!.client_type, sources[0]!.download_type, sources[0]!.gc_service_preference.length], ['GetComics', 1, 6])

  calls.length = 0
  await kapowarr()
  assert.deepEqual(writes(), [])

  process.env.ADMIN_PASSWORD = 'changed'
  await kapowarr()
  process.env.ADMIN_PASSWORD = password
  assert.deepEqual([writes(), given.auth_password], [['PUT /api/settings'], 'changed'])
})

test('indexers: public English movie, TV, music or book ones, no adult sites', () => {
  const indexer = (over: Partial<Indexer>) =>
    ({ name: 'A', protocol: 'torrent', privacy: 'public', language: 'en-US', capabilities: { categories: [{ id: 2000 }] }, ...over }) as Indexer
  assert.ok(wanted(indexer({})))
  for (const id of [3000, 3040, 3030, 7000, 7020]) assert.ok(wanted(indexer({ capabilities: { categories: [{ id }] } })), String(id))
  assert.ok(wanted(indexer({ capabilities: { categories: [{ id: 3000, subCategories: [{ id: 3030 }] }] } })))
  assert.equal(wanted(indexer({ name: 'AdultBooks', capabilities: { categories: [{ id: 7000 }] } })), false)
  for (const over of [{ privacy: 'private' }, { language: 'fr-FR' }, { protocol: 'usenet' }, { name: 'SomethingXXX' }, { capabilities: { categories: [{ id: 6000 }] } }]) {
    assert.equal(wanted(indexer(over)), false, JSON.stringify(over))
  }
})

test('indexers: a failed test moves on to the next mirror, three at most, and fails only when nothing passed', async () => {
  const schema = (definitionName: string, ...indexerUrls: string[]) =>
    ({ definitionName, name: definitionName, protocol: 'torrent', privacy: 'public', language: 'en-US', indexerUrls, fields: [{ name: 'baseUrl' }], capabilities: { categories: [{ id: 3000 }] } })
  const tried: string[] = []
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const part of req) body += part
    if (req.url === '/v1/vpn/status') return res.end('{"status":"running"}')
    if (req.method === 'POST' && req.url === '/api/v1/indexer') {
      const url = JSON.parse(body).fields[0].value
      tried.push(url)
      res.statusCode = url === 'b' ? 201 : 400
      return res.end('{}')
    }
    const lists: Record<string, unknown> = {
      '/api/v1/indexer': [], '/api/v1/indexer/schema': [schema('one', 'a', 'b', 'c'), schema('two', 'd', 'e', 'f', 'g')],
      '/api/v1/appprofile': [{ id: 1 }], '/api/v1/tag': [{ id: 1, label: 'vpn' }, { id: 2, label: 'flaresolverr' }],
    }
    res.end(JSON.stringify(lists[req.url!]))
  })
  servers.push(server)
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  process.env.PROWLARR_URL = process.env.GLUETUN_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  await indexers()
  assert.deepEqual(tried.toSorted(), ['a', 'b', 'd', 'e', 'f'])
})

test('a failing step is reported and does not stop the others', async () => {
  const log = console.error
  console.error = () => {}
  const ok = await runSteps([['a', async () => { throw new Error('down') }], ['b', async () => {}]])
  console.error = log
  assert.equal(ok, false)
  assert.deepEqual(wiringStatus().map((r) => [r.step, r.ok, r.error]), [['a', false, 'down'], ['b', true, null]])
})

test('SABnzbd: a public domain adds its name once, and reports a web UI closed to outside after doing the rest', async () => {
  const calls: Call[] = []
  const misc: Record<string, unknown> = { username: '', host_whitelist: ['sabnzbd'], inet_exposure: 0 }
  let categories: { name: string; dir: string }[] = []
  process.env.SABNZBD_URL = await serve(({ body }) => {
    const form = new URLSearchParams(body)
    if (form.get('mode') === 'get_config') return { config: form.get('section') === 'misc' ? { misc } : { categories } }
    if (form.get('section') === 'categories') categories.push({ name: form.get('name')!, dir: form.get('dir')! })
    else misc[form.get('keyword')!] = form.get('keyword') === 'host_whitelist' ? form.get('value')!.split(',') : form.get('value')
    return {}
  }, calls)
  const writes = () => calls.filter((c) => c.body.includes('mode=set_config')).length

  await sabnzbd()
  assert.deepEqual(misc.host_whitelist, ['sabnzbd'])
  process.env.PUBLIC_DOMAIN = 'Example.com'
  categories = []
  await assert.rejects(sabnzbd(), /External internet access/)
  assert.deepEqual([misc.host_whitelist, misc.inet_exposure, categories.length], [['sabnzbd', 'sabnzbd.example.com'], 0, 3])
  misc.inet_exposure = 4
  const after = writes()
  await sabnzbd()
  assert.equal(writes(), after)
  delete process.env.PUBLIC_DOMAIN
})
