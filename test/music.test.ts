import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, mock, test } from 'node:test'
import { requestInput, titleLine } from '../src/app/requests/view.ts'
import type { Account } from '../src/lib/accounts.ts'
import { db } from '../src/lib/db.ts'
import { listProblems } from '../src/lib/problems.ts'
import { releaseGroups } from '../src/lib/apps/musicbrainz.ts'
import { albumStates, artistFor, createRequest, getRequest, removeRequest, requestLog, search } from '../src/lib/requests/index.ts'
import { checkSoon, musicSearches, searches, tick } from '../src/lib/requests/loop.ts'
import { downloadsOf } from '../src/lib/requests/store.ts'

const admin: Account = { id: 1, username: 'boss', role: 'admin' }
const mum: Account = { id: 2, username: 'mum', role: 'requester' }

const dir = mkdtempSync(join(tmpdir(), 'arrmy-'))
Object.assign(process.env, { ARRMY_DB: join(dir, 'arrmy.db'), SESSION_SECRET: 's', LIDARR_API_KEY: 'k', QBIT_PASSWORD: 'q', PLEX_TOKEN: '', OPENLIBRARY_URL: 'http://127.0.0.1:1' })
const servers: Server[] = []
mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-31T12:00:00Z') })
after(() => {
  for (const s of servers) s.close()
  db().close()
  rmSync(dir, { recursive: true })
})

type Call = { method: string; path: string; query: URLSearchParams; data: any }
async function serve(handle: (call: Call) => unknown): Promise<string> {
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (d) => (body += d))
    req.on('end', () => {
      const url = new URL(req.url!, 'http://x')
      const data = body.startsWith('{') ? JSON.parse(body) : new URLSearchParams(body)
      let answer: unknown
      try {
        answer = handle({ method: req.method!, path: url.pathname.replace(/^\/api\/v[12]/, ''), query: url.searchParams, data })
      } catch (error) {
        console.error(error)
        res.statusCode = 500
      }
      res.setHeader('Set-Cookie', 'SID=abc; path=/')
      res.end(JSON.stringify(answer ?? null))
    })
  })
  servers.push(server)
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ARTIST = uuid(1), ONE = uuid(11), TWO = uuid(12), THREE = uuid(13), OTHER = uuid(99)
const DATES: Record<string, string> = { [ONE]: '2001-02-03', [TWO]: '2005-01-01', [THREE]: '2009-01-01' }
const TITLES: Record<string, string> = { [ONE]: 'First', [TWO]: 'Second', [THREE]: 'Third' }
const HASH = (id: number) => String(id).padStart(40, 'a').toUpperCase()

/** Enough of Lidarr, MusicBrainz and qBittorrent. Albums are listed once `refresh` ran. */
class World {
  artist: any = null
  albums: any[] = []
  files: any[] = []
  queue: any[] = []
  history: any[] = []
  torrents: any[] = []
  commands: any[] = []
  posts: any[] = []
  deletes: string[] = []
  searched: number[] = []
  offers = true

  /** Albums Lidarr never lists. */
  unlisted: string[] = []

  refresh() {
    const wanted: string[] = this.artist.addOptions?.albumsToMonitor ?? []
    this.albums = [ONE, TWO, THREE].flatMap((mbid, i) => (this.unlisted.includes(mbid) ? [] : [{
      id: 101 + i, artistId: 5, foreignAlbumId: mbid, title: TITLES[mbid], releaseDate: `${DATES[mbid]}T00:00:00Z`, monitored: wanted.includes(mbid),
      statistics: { trackCount: 2, trackFileCount: 0 },
    }]))
    delete this.artist.addOptions
  }

  found = () => ({ foreignArtistId: ARTIST, artistName: 'Band', overview: 'They play.', remotePoster: 'http://img/a.jpg', genres: ['Rock'] })

  lidarr = ({ method, path, query, data }: Call): unknown => {
    if (path === '/system/status') return {}
    if (path === '/qualityprofile' || path === '/metadataprofile') return [{ id: 1, name: 'Any' }, { id: 9, name: 'Arrmy' }]
    if (path === '/artist/lookup') return [this.found()]
    if (path === '/album/lookup') {
      return [{ foreignAlbumId: TWO, title: 'Second', albumType: 'Album', secondaryTypes: [], releaseDate: '2005-01-01T00:00:00Z', remoteCover: 'http://img/2.jpg', artist: this.found() },
        { foreignAlbumId: OTHER, title: 'Live', albumType: 'Album', secondaryTypes: ['Live'], artist: this.found() }]
    }
    if (path === '/artist' && method === 'GET') return this.artist ? [this.artist] : []
    if (path === '/artist') {
      this.posts.push(data)
      return (this.artist = { ...data, id: 5, path: '/data/media/music/Band' })
    }
    if (path === '/artist/5' && method === 'PUT') return (this.artist = data)
    if (path === '/artist/5') return this.deletes.push(`${path}?${query}`), (this.artist = null), (this.albums = []), {}
    if (path === '/album') return this.albums
    if (path === '/album/monitor') {
      for (const a of this.albums) if (data.albumIds.includes(a.id)) a.monitored = data.monitored
      return {}
    }
    if (path === '/trackfile') return this.files
    if (path.startsWith('/trackfile/')) return this.deletes.push(path), {}
    if (path === '/release' && method === 'GET') {
      const id = Number(query.get('albumId'))
      this.searched.push(id)
      return this.offers ? [{ guid: `g${id}`, indexerId: 1, indexer: 'Idx', title: `Band - ${id} FLAC`, size: 1000, seeders: 4, leechers: 1, protocol: 'TorrentDownloadProtocol', quality: { quality: { name: 'FLAC' } }, rejections: [] }] : []
    }
    if (path === '/release') {
      this.start(Number(data.albumId))
      return data
    }
    if (path === '/queue') return { records: this.queue }
    if (path.startsWith('/queue/')) {
      const q = this.queue.find((x) => x.id === Number(path.split('/')[2]))
      this.queue = this.queue.filter((x) => x !== q)
      this.deletes.push(`queue ${q.albumId}`)
      return {}
    }
    if (path === '/history/artist') return this.history
    if (path === '/command') return this.commands.push(data), {}
    throw new Error(`${method} ${path}`)
  }

  start(albumId: number) {
    const downloadId = HASH(albumId), title = `Band - ${albumId} FLAC`
    this.torrents.push({ hash: downloadId.toLowerCase(), name: title, state: 'downloading', category: 'music', progress: 0.5, downloaded: 500, size: 1000, dlspeed: 1, num_seeds: 3, num_leechs: 0, has_metadata: true, eta: albumId * 10 })
    this.queue.push({ id: albumId * 10, artistId: 5, albumId, downloadId, title, size: 1000, sizeleft: 500, status: 'downloading', trackedDownloadState: 'downloading', protocol: 'TorrentDownloadProtocol' })
    this.history.push({ albumId, artistId: 5, eventType: 'grabbed', date: new Date().toISOString(), downloadId, sourceTitle: title, data: { guid: `g${albumId}` } })
  }

  import(albumId: number) {
    this.queue = this.queue.filter((q) => q.albumId !== albumId)
    this.history.push({ albumId, artistId: 5, eventType: 'downloadImported', date: new Date().toISOString(), downloadId: HASH(albumId), sourceTitle: 'x', data: {} })
    this.albums.find((a) => a.id === albumId).statistics.trackFileCount = 2
    this.files.push({ id: albumId + 1000, albumId, path: `/data/media/music/Band/${albumId}.flac` })
    Object.assign(this.torrents.find((t) => t.hash === HASH(albumId).toLowerCase()), { progress: 1, state: 'stalledUP' })
  }

  qbit = ({ path, query, data }: Call): unknown => {
    if (path === '/transfer/info') return { connection_status: 'connected' }
    if (path === '/torrents/info') return this.torrents.filter((t) => query.get('hashes')!.split('|').includes(t.hash))
    if (path === '/torrents/delete') this.deletes.push(`torrents ${data.get('hashes').split('|').length}`)
    return ''
  }

  mb = () => ({ 'release-group-count': 3, 'release-groups': [ONE, TWO, THREE].map((id) => ({ id, title: TITLES[id], 'first-release-date': DATES[id], 'secondary-types': [] })) })
}

let world: World
beforeEach(async () => {
  db().exec('DELETE FROM problems; DELETE FROM requests')
  world = new World()
  Object.assign(process.env, {
    LIDARR_URL: await serve((c) => world.lidarr(c)), QBIT_URL: await serve((c) => world.qbit(c)), MUSICBRAINZ_URL: await serve(() => world.mb()),
    RADARR_URL: 'http://127.0.0.1:9', SONARR_URL: 'http://127.0.0.1:9',
  })
})

async function now() {
  checkSoon()
  await tick()
  await searches()
  await musicSearches()
}
/** Lets the loop's retry wait pass. */
async function later() {
  mock.timers.tick(30_000)
  await now()
}
const request = (albums: string[], by = mum) => createRequest(by, { mediaType: 'music', mbid: ARTIST, albums })
/** Requested, added to Lidarr, listed and grabbed. */
async function requested(albums: string[]) {
  const made = await request(albums)
  await now()
  world.refresh()
  await later()
  return made.id
}

test('search finds artists and studio albums, and an artist page lists albums without Lidarr having the artist', async () => {
  const results = await search('band', 'music')
  assert.deepEqual(results.map((r) => [r.title, r.mbid, r.albumMbid ?? null]), [['Band', ARTIST, null], ['Second', ARTIST, TWO]])
  const artist = (await artistFor(ARTIST))!
  assert.deepEqual(artist.albums.map((a) => [a.title, a.year, a.available, a.requested]), [['First', 2001, false, false], ['Second', 2005, false, false], ['Third', 2009, false, false]])
  assert.equal(world.posts.length, 0)
})

test('the artist is added with nothing monitored but the chosen albums, and each is searched and grabbed', async () => {
  const id = (await request([ONE, TWO])).id
  await now()
  assert.equal(world.posts.length, 1)
  assert.deepEqual(world.posts[0].addOptions, { monitor: 'none', albumsToMonitor: [ONE, TWO], searchForMissingAlbums: false })
  assert.equal(world.posts[0].monitorNewItems, 'none')
  assert.equal(world.posts[0].qualityProfileId, 9)
  assert.equal(world.posts[0].rootFolderPath, '/data/media/music')
  assert.deepEqual(world.searched, []) // Lidarr has not listed the albums yet

  world.refresh()
  world.albums[0].monitored = false
  await later()
  assert.deepEqual(world.albums.map((a) => a.monitored), [true, true, false])
  assert.deepEqual(world.searched, [101, 102])
  assert.deepEqual(downloadsOf(id).map((d) => [d.state, d.items, d.protocol]), [['active', '[101]', 'torrent'], ['active', '[102]', 'torrent']])
  assert.ok(!world.commands.some((c) => /search/i.test(c.name)))
  await later()
  assert.deepEqual(albumStates(id).map((a) => a.state), ['Downloading 50%', 'Downloading 50%'])
  assert.equal(getRequest(id)!.left, 'About 17 minutes left') // qBittorrent's own figure, of the slower of the two

  world.import(101)
  await later()
  let row = getRequest(id)!
  assert.deepEqual([row.status, row.albums], ['downloading', { available: 1, total: 2 }])
  assert.match(titleLine(row), /1 of 2 albums Available/)

  world.import(102)
  await later()
  row = getRequest(id)!
  assert.deepEqual([row.status, row.albums], ['available', { available: 2, total: 2 }])
  assert.deepEqual(albumStates(id).map((a) => a.state), ['Available', 'Available'])
  // a Requester's log says nothing of releases
  assert.doesNotMatch(JSON.stringify(requestLog(id, mum)), /FLAC|Idx/)
})

test('more albums of the same artist join the Request; albums in the library cannot be asked for again', async () => {
  const id = await requested([ONE])
  world.import(101)
  await later()
  assert.equal(getRequest(id)!.status, 'available')

  const again = await request([ONE, THREE])
  assert.equal(again.id, id)
  assert.deepEqual([again.status, again.albums], ['requested', { available: 1, total: 2 }])
  await later()
  assert.deepEqual(world.albums.map((a) => a.monitored), [true, false, true])
  assert.equal(world.posts.length, 1)
  assert.deepEqual(world.searched, [101, 103])

  db().exec('DELETE FROM requests')
  await assert.rejects(request([ONE]), /in the library already/)
})

test('nothing found after the whole backoff is a Problem that names the album', async () => {
  world.offers = false
  await requested([TWO])
  for (let i = 0; i < 6; i++) {
    mock.timers.tick(25 * 3_600_000)
    await now()
  }
  assert.deepEqual(listProblems().map((p) => [p.kind, p.summary]), [['nothing-found', 'No search has found an acceptable release of Band Second']])
})

test('Remove deletes only the chosen albums and keeps an artist that has others', async () => {
  const id = await requested([ONE])
  world.albums[2].statistics.trackFileCount = 2
  world.files.push({ id: 2000, albumId: 103, path: '/data/media/music/Band/103.flac' })
  world.files.push({ id: 2001, albumId: 101, path: '/data/media/music/Band/101.flac' })
  await assert.rejects(removeRequest(mum, id), /Only the Admin/)
  await removeRequest(admin, id)
  assert.deepEqual(world.deletes, ['queue 101', '/trackfile/2001', 'torrents 1'])
  assert.equal(world.albums[0].monitored, false)
  assert.ok(world.artist)
  assert.equal(getRequest(id), null)
})

test('Remove deletes the artist when nothing else of it is there', async () => {
  const id = await requested([ONE])
  world.import(101)
  await later()
  await removeRequest(admin, id)
  assert.deepEqual(world.deletes, ['/trackfile/1101', '/artist/5?deleteFiles=false&addImportListExclusion=false', 'torrents 1'])
})

test('only listed albums of a real artist can be requested', async () => {
  await assert.rejects(createRequest(mum, { mediaType: 'music', mbid: '../5', albums: [ONE] }), /not known/)
  await assert.rejects(request([]), /at least one/)
  await assert.rejects(request([OTHER]), /not on the list/)
  await assert.rejects(request(['x']), /not on the list/)
  await assert.rejects(request(Array.from({ length: 201 }, () => ONE)), /At most 200/)
  assert.equal(db().prepare('SELECT count(*) n FROM requests').get()!.n, 0)

  const form = (id: string, ...albums: string[]) => {
    const f = new FormData()
    f.set('mediaType', 'music')
    f.set('id', id)
    for (const a of albums) f.append('album', a)
    return requestInput(f)
  }
  assert.deepEqual(form(ARTIST, ONE, TWO), { mediaType: 'music', mbid: ARTIST, albums: [ONE, TWO] })
  assert.equal(form('7', ONE), null)
  assert.equal(form(ARTIST, `${ONE}&x=1`), null)
})

test('Remove deletes no file outside a folder of the library, and keeps the artist when a list is empty', async () => {
  let id = await requested([ONE])
  const paths = ['/data/media/music/', '/data/media/music', '/data/media/music/.', '/data/media/music/loose.flac', '/data/media/music/Band/../../tv/x.mkv', '/data/media/tv/x.mkv', '/data/media/music//x.flac']
  world.files = paths.map((path, i) => ({ id: i, albumId: 101, path }))
  await removeRequest(admin, id)
  assert.deepEqual(world.deletes.filter((d) => d.startsWith('/trackfile')), [])

  for (const empty of ['files', 'albums'] as const) {
    world = Object.assign(world, { artist: null, deletes: [], files: [], albums: [], queue: [], history: [], torrents: [] })
    id = await requested([ONE])
    world.files = [{ id: 1, albumId: 101, path: '/data/media/music/Band/1.flac' }]
    world[empty] = []
    await removeRequest(admin, id)
    assert.ok(world.artist, empty)
    assert.ok(!world.deletes.some((d) => d.startsWith('/artist')), empty)
  }
})

test('another artist answered for the id is never touched', async () => {
  const id = await requested([ONE])
  world.artist.foreignArtistId = OTHER
  world.files = [{ id: 1, albumId: 101, path: '/data/media/music/Band/1.flac' }]
  world.deletes = []
  await removeRequest(admin, id)
  assert.deepEqual(world.deletes.filter((d) => !d.startsWith('torrents')), [])
  assert.equal(world.albums[0].monitored, true)
})

test('a torrent that also holds an album outside the Request is kept', async () => {
  const id = await requested([ONE])
  world.history.push({ albumId: 102, artistId: 5, eventType: 'grabbed', date: new Date().toISOString(), downloadId: HASH(101), sourceTitle: 'x', data: {} })
  await removeRequest(admin, id)
  assert.ok(!world.deletes.some((d) => d.startsWith('queue') || d.startsWith('torrents')))
  assert.equal(getRequest(id), null)
})

test('an album Lidarr never lists is a Problem, and the others go ahead', async () => {
  world.unlisted = [TWO]
  const id = await requested([ONE, TWO])
  assert.deepEqual(world.searched, [])
  mock.timers.tick(6 * 60_000)
  await now()
  assert.deepEqual(world.searched, [101])
  assert.deepEqual(listProblems().map((p) => p.summary), ['Lidarr does not list 1 chosen album of Band'])
  world.import(101)
  await later()
  assert.deepEqual([getRequest(id)!.status, getRequest(id)!.albums], ['requested', { available: 1, total: 2 }])
})

test('albums take turns of three, and music does not hold up the movie and TV searches', async () => {
  world.offers = false
  await request([ONE, TWO, THREE])
  await now()
  world.refresh()
  world.albums.push(...[4, 5].map((n) => ({ ...world.albums[0], id: 100 + n, foreignAlbumId: uuid(10 + n) })))
  db().prepare('UPDATE requests SET albums = ?').run(JSON.stringify([1, 2, 3, 4, 5].map((n) => ({ mbid: uuid(10 + n), title: `T${n}`, year: null }))))
  mock.timers.tick(30_000)
  checkSoon()
  await tick()
  await searches()
  assert.deepEqual(world.searched, [])
  await musicSearches()
  assert.deepEqual(world.searched, [101, 102, 103])
  await musicSearches()
  assert.deepEqual(world.searched, [101, 102, 103, 104, 105])
  await musicSearches()
  assert.equal(world.searched.length, 5) // the round is over: the usual wait
})

test('MusicBrainz is asked once for an artist asked for twice at once, and never twice within 1.1 s', async () => {
  const at: number[] = []
  process.env.MUSICBRAINZ_URL = await serve(() => (at.push(performance.now()), world.mb()))
  await Promise.all([releaseGroups(uuid(201)), releaseGroups(uuid(201)), releaseGroups(uuid(202))])
  assert.equal(at.length, 2)
  assert.ok(at[1]! - at[0]! >= 1100)
})
