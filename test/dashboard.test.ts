import assert from 'node:assert/strict'
import { test } from 'node:test'
import { absPlay, kavitaSession } from '../src/lib/dashboard/index.ts'
import {
  clock, hours, named, peopleRows, perDay, perHour, periodOf, perWeekday, pictureAsked, type Play, share, since, speed, streamName, top,
} from '../src/lib/dashboard/rules.ts'

const at = (day: number, hour = 20) => new Date(2027, 0, day, hour).getTime() // January 2027; the 4th is a Monday
const film = (who: string, key: string, day: number, more: Partial<Play> = {}): Play =>
  ({ from: 'plex', who, kind: 'film', key, title: key, at: at(day), seconds: 3600, device: 'Chrome', stream: 'Direct play', ...more })
const heard = (whoId: string, key: string, day: number, seconds: number, more: Partial<Play> = {}): Play =>
  ({ from: 'audiobookshelf', who: whoId.toUpperCase(), whoId, kind: 'audiobook', key, title: key, at: at(day), seconds, by: 'Author', ...more })

test('a period is one of the four, and starts at midnight', () => {
  assert.equal(periodOf('7'), '7')
  assert.equal(periodOf('all'), 'all')
  for (const junk of ['8', '', undefined, ['7'], '__proto__', 'constructor']) assert.equal(periodOf(junk), '30')
  assert.equal(since('7', at(10, 15)), new Date(2027, 0, 4).getTime())
  assert.equal(since('all', at(10)), 0)
})

test('a podcast that Audiobookshelf no longer holds has no cover; unknown keeps it', () => {
  const s = { userId: 'u', libraryItemId: 'gone', mediaType: 'podcast', displayTitle: 'Episode', startedAt: 1, timeListening: 60 } as Parameters<typeof absPlay>[0]
  assert.equal(absPlay(s, new Map(), new Set(['here'])).cover, null)
  assert.ok(absPlay(s, new Map(), new Set(['gone'])).cover)
  assert.ok(absPlay(s, new Map(), null).cover)
})

test('a title removed and added again is one title, with the newest id and cover', () => {
  const pod = (key: string, day: number, seconds: number, cover: string) => heard('a', key, day, seconds, { kind: 'podcast', title: 'Potterless', cover })
  assert.deepEqual(top([pod('old', 1, 300_000, 'gone'), pod('new', 2, 30_000, 'here'), pod('old', 1, 100, 'gone')], 'podcast').map((t) => [t.key, t.cover, t.seconds, t.plays]),
    [['new', 'here', 330_100, 3]])
})

test('films rank by plays, audiobooks by time, and a person counts once', () => {
  const plays = [film('Kim', 'Dune', 1), film('Kim', 'Dune', 2), film('Pat', 'Dune', 3), film('Pat', 'Heat', 3, { seconds: 90_000 }),
    heard('a', 'Long book', 1, 50_000), heard('a', 'Short book', 1, 100), heard('b', 'Short book', 2, 100), heard('b', 'Short book', 3, 100)]
  assert.deepEqual(top(plays, 'film').map((t) => [t.title, t.plays, t.people]), [['Dune', 3, 2], ['Heat', 1, 1]])
  assert.deepEqual(top(plays, 'audiobook').map((t) => [t.title, t.seconds, t.people]), [['Long book', 50_000, 1], ['Short book', 300, 2]])
  assert.deepEqual(top(plays, 'podcast'), [])
  assert.equal(top(plays, 'film', 1).length, 1)
})

test('authors, narrators and genres add up listening only', () => {
  const plays = [heard('a', 'One', 1, 100, { narrators: ['Fry', 'Serkis'], genres: ['Fantasy'] }), heard('a', 'Two', 1, 50, { by: 'Other', narrators: ['Fry'] }), film('Kim', 'Dune', 1, { by: 'Author' })]
  assert.deepEqual(named(plays, 'by'), [['Author', 100], ['Other', 50]])
  assert.deepEqual(named(plays, 'narrators'), [['Fry', 150], ['Serkis', 100]])
  assert.deepEqual(named(plays, 'genres'), [['Fantasy', 100]])
})

test('days, hours and weekdays', () => {
  const plays = [film('Kim', 'Dune', 4, { at: at(4, 9) }), heard('a', 'One', 4, 600), { from: 'kindle', who: 'Kindle', kind: 'book', key: 'kindle', title: '', at: at(5, 12), seconds: 300 } as Play,
    film('Kim', 'Old', 1, { at: new Date(2026, 10, 1).getTime() })]
  const days = perDay(plays, at(5, 23), 3)
  assert.deepEqual(days, [{ day: '2027-01-03', watched: 0, listened: 0, read: 0 }, { day: '2027-01-04', watched: 3600, listened: 600, read: 0 }, { day: '2027-01-05', watched: 0, listened: 0, read: 300 }])
  const byHour = perHour(plays)
  assert.equal(byHour[9], 1)
  assert.equal(byHour[20], 1)
  assert.equal(byHour[12], 0, 'the Kindle reports days, not hours')
  assert.equal(perWeekday(plays.slice(0, 3))[0], 4200, 'Monday is first')
  assert.equal(perWeekday(plays.slice(0, 3))[1], 300)
})

test('how Plex played it', () => {
  const plays = [film('Kim', 'A', 1), film('Kim', 'B', 1, { stream: 'Transcode', device: 'Android' }), film('Kim', 'C', 1), heard('a', 'One', 1, 100, { device: 'Abs Android' })]
  assert.deepEqual(share(plays, 'stream'), [['Direct play', 2], ['Transcode', 1]])
  assert.deepEqual(share(plays, 'device'), [['Chrome', 2], ['Android', 1]])
  assert.deepEqual(['transcode', 'copy', 'direct play', '', undefined].map(streamName), ['Transcode', 'Direct stream', 'Direct play', null, null])
})

test('people: an account gets only what is linked to it, never what merely has its name', () => {
  const people = [{ id: 1, username: 'crafty', playsAs: 'CraftyPlayz', absId: 'a', kindle: true }, { id: 2, username: 'kim', playsAs: null, absId: null, kindle: false }]
  const plays = [film('CraftyPlayz', 'Dune', 1), film('kim', 'Heat', 2), heard('a', 'One', 3, 7200), heard('b', 'Two', 1, 60, { who: 'kim' }),
    { from: 'kindle', who: 'Kindle', kind: 'book', key: 'kindle', title: '', at: at(5), seconds: 1800 } as Play]
  const rows = peopleRows(people, plays, { crafty: 3, gone: 9 })
  const crafty = rows.find((r) => r.name === 'crafty')!
  assert.deepEqual([crafty.watched, crafty.plays, crafty.listened, crafty.read, crafty.requests, crafty.lastTitle, crafty.note], [3600, 1, 7200, 1800, 3, 'One', null])
  assert.deepEqual(crafty.devices, ['Chrome'])
  const account = rows.find((r) => r.name === 'kim' && r.note === null)!
  assert.deepEqual([account.watched, account.listened, account.last], [0, 0, null], 'a Plex friend called kim is not the account kim')
  assert.ok(rows.some((r) => r.name === 'kim' && r.note === 'Plex' && r.watched === 3600))
  assert.ok(rows.some((r) => r.name === 'kim' && r.note === 'Audiobookshelf' && r.listened === 60))
  assert.equal(rows[0], crafty, 'most time first')
})

test('only pictures that look like an app gave them are fetched', () => {
  assert.deepEqual(pictureAsked('plex', '/library/metadata/1664/thumb/1798809850'), { from: 'plex', id: '/library/metadata/1664/thumb/1798809850' })
  assert.ok(pictureAsked('abs', 'cfb74598-7a1f-416a-8efc-1301df49f809'))
  assert.ok(pictureAsked('kavita', '41'))
  assert.ok(pictureAsked('nook', '5390eb92b28c'))
  for (const [from, id] of [['plex', '/library/metadata/1/thumb/2?url=http://evil'], ['plex', '/../identity'], ['plex', 'http://evil/library/metadata/1/thumb/2'], ['plex', '/library/metadata/1/thumb/2\n'],
    ['abs', '../users'], ['abs', 'cfb74598-7a1f-416a-8efc-1301df49f809/../..'], ['kavita', '41&apiKey=x'], ['nook', '../api/summary'], ['toString', '1'], ['constructor', '1'], ['', ''], [null, null]])
    assert.equal(pictureAsked(from, id), null, `${from} ${id}`)
})

test('Kavita: a session counts only while pages are still being turned', () => {
  const now = Date.parse('2027-01-01T21:50:00Z')
  const reading = (last: string) => ({
    username: 'sarah', startTimeUtc: '2027-01-01T21:30:00.5',
    activityData: [{ startTimeUtc: '2027-01-01T21:30:00.5', endTimeUtc: last, seriesId: 41, seriesName: 'One Piece', chapterTitle: 'Chapter 4', libraryName: 'Manga', startPage: 80, endPage: 88, totalPages: 212, clientInfo: { browser: 'Safari', deviceType: 'Tablet', ipAddress: '10.0.0.9' } as never }],
  })
  const session = kavitaSession(reading('2027-01-01T21:48:00.1'), now)!
  assert.deepEqual([session.who, session.where, session.title, session.place, session.more, session.doing], ['sarah', 'Kavita on Safari, Tablet', 'One Piece: Chapter 4', 'Page 88 of 212', 'Reading for 20 min', 'reading'])
  assert.ok(!JSON.stringify(session).includes('10.0.0.9'), 'no IP address')
  assert.equal(kavitaSession(reading('2027-01-01T01:39:37.8'), now), null, 'left open since the morning')
  assert.equal(kavitaSession({ username: 'x', startTimeUtc: '2027-01-01T21:49:00', activityData: [] }, now), null)
})

test('words for time and speed', () => {
  assert.deepEqual([0, 59, 60, 3599, 3600, 75_600, 4_000_000].map(hours), ['None', 'None', '1 min', '60 min', '1 h', '21 h', '1,111 h'])
  assert.deepEqual([0, 1860, 4320].map(clock), ['0 min', '31 min', '1 h 12 min'])
  assert.deepEqual([2_206_119, 512_000, 0].map(speed), ['2.1 MB/s', '500 kB/s', '0 kB/s'])
})
