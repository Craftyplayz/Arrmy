import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, mock, test } from 'node:test'
import { POST } from '../src/app/api/hooks/arr/route.ts'
import type { Account } from '../src/lib/accounts.ts'
import { hookToken } from '../src/lib/apps/hookToken.ts'
import { db } from '../src/lib/db.ts'
import { listProblems } from '../src/lib/problems.ts'
import {
  createRequest, getRequest, grabRelease, listRequests, releasesFor, removeRequest, requestLog, search, searchAgain, stuck, titleFor, tryAnotherRelease,
} from '../src/lib/requests/index.ts'
import { checkSoon, recover, searches, tick } from '../src/lib/requests/loop.ts'
import { downloadsOf } from '../src/lib/requests/store.ts'

const admin: Account = { id: 1, username: 'boss', role: 'admin' }
const mum: Account = { id: 2, username: 'mum', role: 'requester' }

const dir = mkdtempSync(join(tmpdir(), 'arrmy-'))
Object.assign(process.env, { ARRMY_DB: join(dir, 'arrmy.db'), SESSION_SECRET: 's', RADARR_API_KEY: 'k', SONARR_API_KEY: 'k', QBIT_PASSWORD: 'q', PLEX_TOKEN: '', OPENLIBRARY_URL: 'http://127.0.0.1:1' })
const servers: Server[] = []
mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-31T12:00:00Z') })
after(() => {
  for (const s of servers) s.close()
  db().close()
  rmSync(dir, { recursive: true })
})

class Refuse { status: number; constructor(status: number) { this.status = status } }
type Call = { method: string; path: string; query: URLSearchParams; data: any }
async function serve(handle: (call: Call) => unknown): Promise<string> {
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (d) => (body += d))
    req.on('end', async () => {
      const url = new URL(req.url!, 'http://x')
      const data = body.startsWith('{') ? JSON.parse(body) : new URLSearchParams(body)
      let answer: unknown
      try {
        answer = await handle({ method: req.method!, path: url.pathname.replace(/^\/api\/v[23]/, ''), query: url.searchParams, data })
      } catch (error) {
        console.error(error)
        answer = new Refuse(500)
      }
      if (answer instanceof Refuse) { res.statusCode = answer.status; answer = { message: 'refused' } }
      res.setHeader('Set-Cookie', 'SID=abc; path=/')
      res.end(JSON.stringify(answer ?? null))
    })
  })
  servers.push(server)
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

/** Enough of Radarr, Sonarr, qBittorrent and Plex to grab, stall, blocklist and import. */
class World {
  torrents: any[] = []
  status = 'connected'
  library: any[] = []
  queue: any[] = []
  history: any[] = []
  blocklisted: string[] = []
  offered: string[] = []
  grabs: string[] = []
  lookups = 0
  commands: any[] = []
  deletes: string[] = []
  episodes: any[] = []
  plex: string[] | null = null
  scans = 0
  released = true
  filmStatus = 'released'
  runTime = ''
  /** Runs instead of answering POST /release. */
  onGrab: (() => Refuse | void) | null = null
  tv: boolean
  constructor(tv = false) { this.tv = tv }

  hash = (name: string) => Buffer.from(name.padEnd(20)).toString('hex')
  itemsOf = (name: string) => (this.tv ? (/E(\d+)/.test(name) ? [100 + Number(/E(\d+)/.exec(name)![1])] : this.episodes.map((e) => e.id)) : [7])
  poster = [{ coverType: 'poster', remoteUrl: 'http://img/p.jpg' }]
  title = () => (this.tv
    ? { title: 'Show', year: 2020, tvdbId: 55, images: this.poster, status: 'continuing', seasons: [0, 1, 2].map((seasonNumber) => ({ seasonNumber, monitored: true })) }
    : { title: 'Film', year: 2020, tmdbId: 603, images: this.poster })

  arr = ({ method, path, query, data }: Call): unknown => {
    const base = this.tv ? '/series' : '/movie'
    if (path === '/system/status') return {}
    if (path === '/qualityprofile') return [{ id: 1, name: 'Any' }, { id: 9, name: 'Arrmy' }]
    if (path === '/movie/lookup/tmdb') return ++this.lookups, this.title()
    if (path === `${base}/lookup`) return ++this.lookups, [this.title()]
    if (path === base && method === 'GET') return this.library.map((x) => ({ ...x, isAvailable: this.released, status: this.filmStatus, runtime: 150, digitalRelease: '2027-04-01T00:00:00Z' }))
    if (path === base) return this.library.push({ ...data, id: 7 }), { ...data, id: 7 }
    if (path.startsWith(`${base}/`) && method === 'PUT') return (this.library[0] = data)
    if (path.startsWith(`${base}/`) && method === 'DELETE') return this.deletes.push(path + '?' + query), (this.library = []), {}
    if (path === '/episode') return this.episodes
    if (path === '/episode/monitor') {
      for (const e of this.episodes) if (data.episodeIds.includes(e.id)) e.monitored = data.monitored
      return {}
    }
    if (path === '/episodefile') return this.episodes.filter((e) => e.hasFile).map((e) => ({ id: e.id, seasonNumber: e.seasonNumber, path: `/tv/${e.id}` }))
    if (path.startsWith('/episodefile/')) return this.deletes.push(path), {}
    if (path === '/release' && method === 'GET') {
      return this.offered.map((name) => ({
        guid: name, indexerId: 1, indexer: 'Idx', title: name, size: 1000, seeders: 4, leechers: 1, protocol: 'torrent', quality: { quality: { name: 'WEBDL-1080p' } },
        languages: [{ id: 1, name: 'English' }], mappedEpisodeInfo: this.itemsOf(name).map((id) => ({ id })),
        rejected: /BAD/.test(name) || this.blocklisted.includes(name), temporarilyRejected: false,
        rejections: /BAD/.test(name) ? ['Unknown quality'] : this.blocklisted.includes(name) ? ['Release is blocklisted'] : [],
      }))
    }
    if (path === '/release') {
      const refusal = this.onGrab?.()
      if (refusal) return refusal
      this.start(data.guid)
      return data
    }
    if (path === '/queue') return { records: this.queue }
    if (path.startsWith('/queue/')) {
      const { downloadId, title } = this.queue.find((q) => q.id === Number(path.split('/')[2]))!
      if (query.get('blocklist') === 'true') this.blocklisted.push(title)
      assert.equal(query.get('skipRedownload'), 'true')
      if (query.get('removeFromClient') === 'true') this.torrents = this.torrents.filter((t) => t.hash.toUpperCase() !== downloadId)
      this.queue = this.queue.filter((q) => q.downloadId !== downloadId)
      return {}
    }
    if (path.startsWith('/history/')) return this.history
    if (path === '/command') return this.commands.push(data), {}
    throw new Error(`${method} ${path}`)
  }

  start(name: string) {
    this.grabs.push(name)
    this.torrents.push({
      hash: this.hash(name), name, state: 'metaDL', category: this.tv ? 'tv' : 'movies', progress: 0, downloaded: 0, size: -1, dlspeed: 0,
      num_seeds: 0, num_leechs: 0, has_metadata: false,
    })
    for (const item of this.itemsOf(name)) {
      const ids = this.tv ? { seriesId: 7, episodeId: item } : { movieId: item }
      this.queue.push({ ...ids, id: Math.floor(Math.random() * 1e9), downloadId: this.hash(name).toUpperCase(), title: name, size: 1000, sizeleft: 1000,
        status: 'downloading', trackedDownloadState: 'downloading', protocol: 'torrent', indexer: 'Idx', outputPath: `/data/torrents/${name}` })
      this.history.push({ ...ids, eventType: 'grabbed', date: new Date().toISOString(), downloadId: this.hash(name).toUpperCase(), sourceTitle: name, data: { guid: name } })
    }
  }
  torrent = (name: string) => this.torrents.find((t) => t.name === name)
  finish(name: string) { Object.assign(this.torrent(name), { state: 'stalledUP', progress: 1, downloaded: 1000, size: 1000, has_metadata: true }) }
  import(name: string) {
    this.queue = this.queue.filter((q) => q.title !== name)
    for (const item of this.itemsOf(name)) {
      this.history.push({ movieId: this.tv ? undefined : item, episodeId: this.tv ? item : undefined, eventType: 'downloadFolderImported', date: new Date().toISOString(),
        downloadId: this.hash(name).toUpperCase(), sourceTitle: name, data: { importedPath: `/media/${item}.mkv` }, quality: { quality: { name: 'WEBDL-1080p' } }, languages: [{ id: 1, name: 'English' }] })
      if (this.tv) this.episodes.find((e) => e.id === item).hasFile = true
      else Object.assign(this.library[0], { hasFile: true, movieFile: { id: 1, path: `/media/${item}.mkv`, mediaInfo: { runTime: this.runTime } } })
    }
  }

  qbit = ({ path, query, data }: Call): unknown => {
    if (path === '/transfer/info') return { connection_status: this.status }
    if (path === '/torrents/info') return this.torrents.filter((t) => query.get('hashes')!.split('|').includes(t.hash))
    if (path === '/torrents/delete') {
      this.deletes.push(`torrents ${data.get('hashes').split('|').length}`)
      this.torrents = this.torrents.filter((t) => !data.get('hashes').split('|').includes(t.hash))
    }
    return ''
  }
  plexServer = ({ path }: Call): unknown => {
    if (path === '/library/sections') return { MediaContainer: { Directory: [{ key: '1', type: 'movie' }, { key: '2', type: 'show' }] } }
    if (path.endsWith('/refresh')) return this.scans++, ''
    return { MediaContainer: { Metadata: (this.plex ?? []).map((id) => ({ Guid: [{ id }] })) } }
  }
}

let world: World
async function begin(tv = false) {
  world = new World(tv)
  const url = await serve((c) => world.arr(c))
  const dead = 'http://127.0.0.1:9'
  Object.assign(process.env, {
    RADARR_URL: tv ? dead : url, SONARR_URL: tv ? url : dead, QBIT_URL: await serve((c) => world.qbit(c)), PLEX_URL: await serve((c) => world.plexServer(c)), PLEX_TOKEN: '',
  })
}
/** Lets time pass in ticks of 30 seconds, as the loop would. */
async function pass(minutes: number) {
  for (let i = 0; i < minutes * 2; i++) {
    mock.timers.tick(30_000)
    await tick()
    await searches()
  }
}
/** Now, without waiting: what a webhook brings about. */
async function now() {
  checkSoon()
  await tick()
  await searches()
}
/** A new process on the same database. */
function restart() {
  delete (globalThis as { arrmyRequests?: unknown }).arrmyRequests
  recover()
}
beforeEach(() => {
  db().exec('DELETE FROM problems; DELETE FROM requests')
  restart()
})
const film = () => createRequest(mum, { mediaType: 'movie', tmdbId: 603 })
const steps = (id: number, kind: string) => requestLog(id, admin).filter((s) => s.kind === kind)

test('a movie, from Request to Available, with the whole log', async () => {
  await begin()
  world.offered = ['BAD-1', 'GOOD-1']
  const { id, status, poster } = await film()
  assert.deepEqual([status, poster], ['requested', 'http://img/p.jpg'])
  assert.equal((await createRequest(admin, { mediaType: 'movie', tmdbId: 603 })).id, id)
  assert.equal(listRequests().length, 1)
  await now()
  const [added] = world.library
  assert.deepEqual([added.qualityProfileId, added.monitored, added.addOptions.searchForMovie, added.rootFolderPath], [9, true, false, '/data/media/movies'])
  assert.deepEqual(world.grabs, ['GOOD-1'])
  assert.deepEqual([getRequest(id)!.status, getRequest(id)!.percent, getRequest(id)!.stuckReason], ['downloading', 0, null], 'a fresh torrent fetching its file list is not Stuck')

  Object.assign(world.torrent('GOOD-1'), { state: 'downloading', has_metadata: true, progress: 0.5, downloaded: 500, size: 1000, dlspeed: 50, num_seeds: 8 })
  await pass(1)
  assert.deepEqual([getRequest(id)!.percent, getRequest(id)!.stuckReason], [50, null])
  const asked = world.lookups
  assert.deepEqual((await search('film', 'all')).map((r) => [r.mediaType, r.request?.id, r.request?.status]), [['movie', id, 'downloading']])
  assert.equal((await search(' Film', 'all')).length, 1)
  assert.equal(world.lookups - asked, 2, 'the same search a moment later asks Radarr and Sonarr nothing')
  assert.deepEqual([(await titleFor('movie', 603))!.request?.id, (await titleFor('movie', 603))!.title, world.lookups - asked], [id, 'Film', 2], 'nor does a visit to a title that was just found')
  assert.equal((await titleFor('movie', 604)) && world.lookups - asked, 3, 'a title no search found is asked for')

  world.finish('GOOD-1')
  await pass(1)
  assert.equal(getRequest(id)!.stuckReason, 'Waiting to import')
  world.import('GOOD-1')
  await now()
  assert.equal(getRequest(id)!.status, 'available')
  assert.equal(world.torrents.length, 1, 'it keeps seeding')

  const log = requestLog(id, admin)
  assert.deepEqual(log.map((s) => s.kind).sort(), ['available', 'download', 'grab', 'import', 'requested', 'search'])
  assert.ok(log.every((s) => s.endedAt))
  const searched = steps(id, 'search')[0].detail as any
  assert.deepEqual([searched.found, searched.acceptable, searched.releases[0].turnedDown], [2, 1, ['Unknown quality']])
  assert.equal((steps(id, 'download')[0].detail as any).bestSeeders, 8)
  assert.ok((steps(id, 'download')[0].detail as any).samples.length > 0)
  assert.deepEqual((steps(id, 'import')[0].detail as any).files, [{ file: '/media/7.mkv', quality: 'WEBDL-1080p', languages: ['English'] }])
  assert.match((steps(id, 'available')[0].detail as any).note, /PLEX_TOKEN/)
  assert.doesNotMatch(JSON.stringify(requestLog(id, mum)), /GOOD|BAD|Idx|mkv/)
})

test('dead releases are blocklisted and swapped until none are left: one Problem, and a restart in between changes nothing', async () => {
  await begin()
  world.offered = ['DEAD-1', 'DEAD-2']
  const { id } = await film()
  await now()
  await pass(4)
  restart()
  assert.deepEqual([world.grabs, world.blocklisted], [['DEAD-1'], []])
  await pass(2)
  restart()
  await pass(1)
  assert.deepEqual([world.grabs, world.blocklisted], [['DEAD-1', 'DEAD-2'], ['DEAD-1']])
  assert.equal(listProblems().length, 0)

  // the second starts, then stalls
  Object.assign(world.torrent('DEAD-2'), { state: 'downloading', has_metadata: true, progress: 0.4, downloaded: 400, size: 1000 })
  await pass(14)
  assert.match((await stuck()).requests[0].reason, /^Stalled at 40%, last moved 1\d minutes ago, 0 seeders$/)
  world.torrent('DEAD-2').downloaded = 401
  await pass(14)
  assert.equal(world.blocklisted.length, 1, 'progress starts the 15 minutes over')
  await pass(3)
  assert.deepEqual([world.grabs, world.blocklisted, world.torrents], [['DEAD-1', 'DEAD-2'], ['DEAD-1', 'DEAD-2'], []])
  assert.deepEqual(listProblems().map((p) => [p.kind, p.requestId, (p.detail as any).tried.length]), [['out-of-releases', id, 2]])
  restart()
  await pass(30)
  assert.equal(listProblems(true).length, 1, 'still the same one after more searches')
  assert.equal(getRequest(id)!.status, 'requested')

  // the Doctarr sees why, and picks a new one: the Problem closes once it moves
  world.offered.push('NEW-1')
  const found = await releasesFor(id)
  assert.match(found[0].reasons[0], /^Tried already: It never started/)
  await grabRelease(id, found[2])
  assert.equal(listProblems().length, 1)
  Object.assign(world.torrent('NEW-1'), { state: 'downloading', has_metadata: true, progress: 0.1, downloaded: 100 })
  await pass(1)
  assert.deepEqual([listProblems().length, listProblems(true)[0].status, getRequest(id)!.status], [0, 'resolved', 'downloading'])
})

test('no answer to a grab: it is not sent twice, before or after a restart', async () => {
  await begin()
  world.offered = ['A', 'B']
  // the app takes it, but the answer is lost
  world.onGrab = () => { world.start('A'); servers.at(-3)!.closeAllConnections(); return new Refuse(500) }
  const say = mock.method(console, 'error', () => {})
  const { id } = await film()
  await now()
  world.onGrab = null
  restart()
  await pass(1)
  say.mock.restore()
  assert.deepEqual(world.grabs, ['A'])
  assert.deepEqual(downloadsOf(id).map((d) => [d.title, d.state]), [['A', 'active']])

  // and one that never got anywhere is sent again
  await begin()
  db().exec('DELETE FROM requests')
  world.offered = ['A']
  world.onGrab = () => { servers.at(-3)!.closeAllConnections(); return new Refuse(500) }
  const second = await film()
  const quiet = mock.method(console, 'error', () => {})
  await now()
  await pass(1)
  assert.deepEqual(downloadsOf(second.id).map((d) => d.state), ['grabbing'])
  world.onGrab = null
  await pass(3)
  quiet.mock.restore()
  assert.deepEqual(world.grabs, ['A'])
})

test('an indexer that refuses a release: the next one is taken', async () => {
  await begin()
  world.offered = ['A', 'B']
  world.onGrab = () => { world.onGrab = null; return new Refuse(409) }
  const { id } = await film()
  await now()
  assert.deepEqual(world.grabs, ['B'])
  assert.deepEqual(downloadsOf(id).map((d) => d.state), ['refused', 'active'])
})

test('never dead: paused, in another category, or while qBittorrent has no connection', async () => {
  await begin()
  world.offered = ['A', 'B']
  await film()
  await now()
  world.status = 'disconnected'
  await pass(20)
  assert.match((await stuck()).notices[0], /no connection/)
  world.status = 'connected'
  world.torrent('A').state = 'stoppedDL'
  await pass(20)
  Object.assign(world.torrent('A'), { state: 'metaDL', category: 'mine' })
  await pass(20)
  assert.deepEqual([world.grabs, world.blocklisted, world.deletes], [['A'], [], []])
})

test('a dead torrent that is not in the app\'s queue is deleted from qBittorrent and noted', async () => {
  await begin()
  world.offered = ['A', 'B']
  const { id } = await film()
  await now()
  world.queue = []
  await pass(8)
  assert.deepEqual(world.deletes, ['torrents 1'])
  assert.match((steps(id, 'swap')[0].detail as any).note, /not in the app's queue/)
  assert.deepEqual(world.grabs, ['A', 'B'])
})

test('apps that are down only make a Request wait', async () => {
  await begin()
  const { id } = await film()
  const up = process.env.RADARR_URL
  const quiet = mock.method(console, 'error', () => {})
  process.env.RADARR_URL = 'http://127.0.0.1:9'
  await pass(60)
  quiet.mock.restore()
  assert.equal(listProblems().length, 0)
  assert.match((await stuck()).notices.join(), /Radarr is not answering/)
  process.env.RADARR_URL = up
  world.offered = ['A']
  await pass(2)
  assert.equal(getRequest(id)!.status, 'downloading')
})

test('not released yet, then nothing acceptable, searched again on a backoff', async () => {
  await begin()
  world.released = false
  world.offered = ['BAD-1']
  const { id } = await film()
  await now()
  await pass(1)
  assert.equal(getRequest(id)!.stuckReason, null, 'waiting for a release date is not Stuck')
  assert.equal(getRequest(id)!.waiting, 'Not released yet, expected 2027-04-01')
  assert.deepEqual((await stuck()).requests, [])
  assert.equal(steps(id, 'search').length, 0)
  world.released = true
  await pass(60)
  assert.equal(steps(id, 'search').length, 2, 'at once and after 15 minutes; the third comes an hour later')
  assert.deepEqual(steps(id, 'search').map((s) => [s.detail?.found, (s.detail?.releases as unknown[] | undefined)?.length]).sort(), [[1, undefined], [1, 1]], 'only the latest list is kept, the counts stay')
  assert.match((await stuck()).requests[0].reason, /^Nothing acceptable found, last searched \d+ minutes ago: Unknown quality \(1\)$/)
  assert.equal(listProblems().length, 0)
})

test('a film still in cinemas is searched; nothing acceptable is no Problem; a file of another length is', async () => {
  await begin()
  Object.assign(world, { released: false, filmStatus: 'inCinemas', offered: ['BAD-1'], runTime: '1:32:10' })
  const { id } = await film()
  await now()
  for (const minutes of [15, 60, 360, 1440, 1440]) {
    mock.timers.tick(minutes * 60_000)
    await now()
  }
  assert.deepEqual([steps(id, 'search').length, listProblems().length, getRequest(id)!.waiting], [6, 0, null])
  assert.match(getRequest(id)!.stuckReason!, /^Still in cinemas, no good copy yet, last searched/)
  world.offered = ['A']
  mock.timers.tick(24 * 60 * 60_000)
  await now()
  assert.deepEqual(world.grabs, ['A'])
  world.finish('A')
  await pass(1)
  world.import('A')
  await now()
  assert.deepEqual(listProblems().map((p) => [p.kind, p.summary]), [['reported:wrong', 'The file of Film runs 92 minutes, but the film runs 150: it may be another film']])
})

test('nothing acceptable in the whole backoff: one Problem, still searched daily, closed when a download moves', async () => {
  await begin()
  world.offered = ['BAD-1', 'BAD-2']
  const { id } = await film()
  await now()
  for (const minutes of [15, 60, 360]) {
    mock.timers.tick(minutes * 60_000)
    await now()
  }
  assert.deepEqual([steps(id, 'search').length, listProblems().length], [4, 0])
  for (let day = 0; day < 2; day++) {
    mock.timers.tick(24 * 60 * 60_000)
    await now()
    assert.deepEqual(listProblems().map((p) => [p.kind, (p.detail as any).lastSearch]), [['nothing-found', { found: 2, turnedDown: 'Unknown quality (2)' }]])
  }
  assert.equal(steps(id, 'search').length, 6)
  world.offered = ['A']
  mock.timers.tick(24 * 60 * 60_000)
  await now()
  assert.equal(listProblems().length, 1)
  Object.assign(world.torrent('A'), { state: 'downloading', has_metadata: true, progress: 0.1, downloaded: 100 })
  await pass(1)
  assert.equal(listProblems().length, 0)
})

test('an import the app cannot do is retried, then a Problem, which closes when it goes in', async () => {
  await begin()
  world.offered = ['A']
  const { id } = await film()
  await now()
  world.finish('A')
  Object.assign(world.queue[0], { trackedDownloadState: 'importBlocked', status: 'completed', statusMessages: [{ title: 'A', messages: ['Sample'] }] })
  await pass(25)
  assert.deepEqual(world.commands.map((c) => [c.name, c.importMode, c.path]), Array(3).fill(['DownloadedMoviesScan', 'copy', '/data/torrents/A']))
  assert.equal(listProblems().length, 0)
  await pass(10)
  assert.deepEqual(listProblems().map((p) => [p.kind, (p.detail as any).appSays]), [['import-failed', ['Sample']]])
  world.import('A')
  await now()
  assert.deepEqual([getRequest(id)!.status, listProblems().length], ['available', 0])
})

test('Available only when Plex shows it', async () => {
  await begin()
  process.env.PLEX_TOKEN = 'secret'
  world.offered = ['A']
  const { id } = await film()
  await now()
  world.finish('A')
  world.import('A')
  await pass(2)
  assert.equal(getRequest(id)!.stuckReason, 'Imported, waiting for Plex to show it')
  assert.equal(world.scans, 1)
  world.plex = ['tmdb://1', 'tmdb://603']
  await pass(1)
  assert.equal(getRequest(id)!.status, 'available')
  assert.ok(steps(id, 'plex')[0].endedAt)
})

test('a show: only the seasons asked for, seasons added by anyone, and removing them', async () => {
  await begin(true)
  const episode = (id: number, seasonNumber: number, episodeNumber: number, airDateUtc: string) => ({ id, seasonNumber, episodeNumber, airDateUtc, hasFile: false, monitored: false })
  world.episodes = [episode(101, 1, 1, '2020-01-01T00:00:00Z'), episode(102, 1, 2, '2020-01-08T00:00:00Z'), episode(103, 1, 3, '2027-06-01T00:00:00Z')]
  world.offered = ['Show.E1', 'Show.E2']
  await assert.rejects(createRequest(mum, { mediaType: 'tv', tvdbId: 55, seasons: [7] }), /does not have that season/)
  const { id, seasons } = await createRequest(mum, { mediaType: 'tv', tvdbId: 55, seasons: [1] })
  assert.deepEqual(seasons, [1])
  await now()
  assert.deepEqual(world.library[0].seasons.map((s: any) => s.monitored), [false, true, false])
  assert.equal(world.library[0].addOptions.searchForMissingEpisodes, false)
  assert.deepEqual(world.grabs, ['Show.E1', 'Show.E2'])
  for (const name of world.grabs) { world.finish(name); world.import(name) }
  await pass(1)
  assert.equal(getRequest(id)!.status, 'available', 'every aired episode is in')

  const added = await createRequest(admin, { mediaType: 'tv', tvdbId: 55 })
  assert.deepEqual([added.id, added.seasons, added.status, added.requestedBy], [id, [1, 2], 'requested', 'mum'])
  assert.equal(steps(id, 'requested')[1].label, 'boss added season 2')
  world.episodes.push(episode(104, 2, 1, '2021-01-01T00:00:00Z'))
  world.offered = ['Show.E4']
  await now()
  assert.deepEqual(world.library[0].seasons.map((s: any) => s.monitored), [false, true, true])
  assert.deepEqual(world.grabs, ['Show.E1', 'Show.E2', 'Show.E4'])

  await assert.rejects(removeRequest(mum, id), /Only the Admin/)
  assert.equal(world.torrents.length, 3)
  await removeRequest(admin, id)
  assert.deepEqual(world.deletes, ['/series/7?deleteFiles=true', 'torrents 2'])
  assert.deepEqual([world.torrents, listRequests()], [[], []])
  assert.equal(db().prepare('SELECT action FROM audit_log ORDER BY id DESC').get()?.action, 'Request removed')
})

test('a show that is followed gets a new season once an episode of it is out, also when Available', async () => {
  await begin(true)
  const episode = (id: number, seasonNumber: number, airDateUtc: string, hasFile = false) => ({ id, seasonNumber, episodeNumber: 1, airDateUtc, hasFile, monitored: false })
  world.episodes = [episode(101, 1, '2020-01-01T00:00:00Z', true), episode(102, 2, '2021-01-01T00:00:00Z', true)]
  const { id, follows } = await createRequest(mum, { mediaType: 'tv', tvdbId: 55, seasons: [1, 2], follow: true })
  assert.equal(follows, true)
  await now()
  await pass(1)
  assert.equal(getRequest(id)!.status, 'available')

  // announced, with a special that is out: nothing to search for yet
  world.library[0].seasons.push({ seasonNumber: 3, monitored: false })
  world.episodes.push(episode(100, 0, '2021-06-01T00:00:00Z'), episode(103, 3, new Date(Date.now() + 90 * 60_000).toISOString()))
  world.offered = ['Show.E3']
  await pass(61)
  assert.deepEqual([getRequest(id)!.status, getRequest(id)!.seasons, world.grabs], ['available', [1, 2], []])

  await pass(61)
  assert.deepEqual([getRequest(id)!.status, getRequest(id)!.seasons, world.grabs], ['downloading', [1, 2, 3], ['Show.E3']])
  assert.deepEqual(steps(id, 'requested').map((s) => s.label), ['Requested by mum', 'Season 3 came out and was added'])
  assert.deepEqual(world.library[0].seasons.map((s: any) => s.monitored), [false, true, true, true])
  assert.equal(listProblems().length, 0)
})

test('a show that is not followed gets no new season until someone turns that on; adding seasons without it leaves it on', async () => {
  await begin(true)
  world.episodes = [1, 2, 3].map((season) => ({ id: 100 + season, seasonNumber: season, episodeNumber: 1, airDateUtc: '2020-01-01T00:00:00Z', hasFile: true, monitored: false }))
  const { id, follows } = await createRequest(mum, { mediaType: 'tv', tvdbId: 55, seasons: [1] })
  assert.equal(follows, false)
  await now()
  world.library[0].seasons.push({ seasonNumber: 3, monitored: false })
  await pass(61)
  assert.deepEqual([getRequest(id)!.status, getRequest(id)!.seasons], ['available', [1]])

  assert.equal((await createRequest(mum, { mediaType: 'tv', tvdbId: 55, seasons: [2], follow: true })).follows, true)
  assert.equal((await createRequest(mum, { mediaType: 'tv', tvdbId: 55, seasons: [0] })).follows, true)
  await pass(1)
  assert.deepEqual(getRequest(id)!.seasons, [0, 1, 2, 3])
})

test('specials without a release do not hold up the show, but are searched for', async () => {
  await begin(true)
  world.episodes = [0, 1].map((season) => ({ id: 101 + season, seasonNumber: season, episodeNumber: 1, airDateUtc: '2020-01-01T00:00:00Z', hasFile: season === 1, monitored: true }))
  const { id } = await createRequest(mum, { mediaType: 'tv', tvdbId: 55, seasons: [1] })
  await now()
  await pass(1)
  assert.equal(getRequest(id)!.status, 'available')
  await createRequest(mum, { mediaType: 'tv', tvdbId: 55, seasons: [0] })
  assert.equal(getRequest(id)!.status, 'requested')
  await pass(2)
  assert.equal(steps(id, 'search').length, 1)
  assert.equal(getRequest(id)!.status, 'available')
  assert.equal(steps(id, 'available')[1].label, 'Ready to watch (1 special not found)')
  world.offered = ['Show.E1']
  await searchAgain(admin, id)
  await pass(1)
  assert.deepEqual(world.grabs, ['Show.E1'], 'Search again still looks for them')
})

test('Remove leaves the seasons nobody requested here', async () => {
  await begin(true)
  world.episodes = [1, 2].map((season) => ({ id: 100 + season, seasonNumber: season, episodeNumber: 1, airDateUtc: '2020-01-01T00:00:00Z', hasFile: true, monitored: true }))
  const { id } = await createRequest(mum, { mediaType: 'tv', tvdbId: 55, seasons: [1] })
  await now()
  await pass(1)
  assert.equal(getRequest(id)!.status, 'available', 'it was in the library already')
  await removeRequest(admin, id)
  assert.deepEqual(world.deletes, ['/episodefile/101'])
  assert.equal(world.library[0].seasons[1].monitored, false)
})

test("only the Admin can use the Admin's actions", async () => {
  await begin()
  world.offered = ['A', 'B']
  const { id } = await film()
  await now()
  for (const action of [removeRequest, searchAgain, tryAnotherRelease]) await assert.rejects(action(mum, id), /Only the Admin/)
  assert.deepEqual(world.deletes, [])
  Object.assign(world.torrent('A'), { state: 'downloading', has_metadata: true, progress: 0.5, downloaded: 500 })
  await tryAnotherRelease(admin, id)
  await now()
  await now()
  await now()
  assert.deepEqual([world.blocklisted, world.grabs], [['A'], ['A', 'B']])
  await searchAgain(admin, id)
  await searchAgain({ ...admin, username: 'doctarr' }, id)
  const log = JSON.stringify(requestLog(id, admin))
  assert.match(log, /The Admin asked for another search/)
  assert.match(log, /The Doctarr asked for another search/)
})

test('the webhook refuses a wrong token and takes the right one', async () => {
  const hook = (token: string, body = '{"eventType":"Test"}') => POST(new Request(`http://arrmy:3000/api/hooks/arr?token=${token}`, { method: 'POST', body }))
  assert.equal((await hook('')).status, 401)
  assert.equal((await hook('x'.repeat(hookToken().length))).status, 401)
  assert.equal((await hook(hookToken(), 'nonsense')).status, 400)
  assert.equal((await hook(hookToken())).status, 200)
  assert.equal((await hook(hookToken(), JSON.stringify({ x: 'x'.repeat(1024 * 1024) }))).status, 413)
  const tunnel = new Request(`http://arrmy:3000/api/hooks/arr?token=${hookToken()}`, { method: 'POST', body: '{}', headers: { 'cf-connecting-ip': '1.2.3.4' } })
  assert.equal((await POST(tunnel)).status, 404, 'not through the tunnel')
})
