import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { registerHooks } from 'node:module'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { type Account, adminReady, createRequester, deleteRequester, listAccounts } from '../src/lib/accounts.ts'
import { auditLog } from '../src/lib/audit.ts'
import { calendarMadeAt, isCalendarToken, newCalendarToken, removeCalendar } from '../src/lib/calendar.ts'
import { db } from '../src/lib/db.ts'
import { forgetUpcoming, upcoming } from '../src/lib/requests/upcoming.ts'
import { type Entry, toIcs, upcomingEntries } from '../src/lib/requests/upcomingrules.ts'

// Next's request functions only work inside its server
let jar: { value: string } | undefined
const fakes = {
  cookies: async () => ({ get: () => jar }),
  headers: async () => new Headers({ host: 'arrmy.lan:7654' }),
  redirect: (to: string) => { throw new Error(`redirect ${to}`) },
  notFound: () => { throw new Error('not found') },
  refresh: () => {},
}
Object.assign(globalThis, { fakes })
registerHooks({
  resolve: (specifier, context, next) => /^next\/(headers|navigation|cache)$/.test(specifier)
    ? { url: `data:text/javascript,export const { ${Object.keys(fakes)} } = globalThis.fakes`, shortCircuit: true }
    : next(specifier === 'next/server' ? 'next/server.js' : specifier, context),
})
const { GET } = await import('../src/app/api/calendar/[token]/route.ts')
const { proxy } = await import('../src/proxy.ts')
const { NextRequest } = await import('next/server.js')

const NOW = new Date(2027, 0, 1, 12).getTime(), DAY = 86_400_000
const noon = (offset: number) => new Date(NOW + offset * DAY).toISOString()
const date = (offset: number) => noon(offset).slice(0, 10)
const episode = (offset: number, seasonNumber: number, episodeNumber: number, title = 'Pilot', tvdbId = 5) =>
  ({ airDateUtc: noon(offset), seasonNumber, episodeNumber, title, series: { title: `Show ${tvdbId}`, tvdbId } })

const dir = mkdtempSync(join(tmpdir(), 'arrmy-upcoming-'))
let sonarrDown = false
const asked: string[] = []
const answering = (app: string, answer: () => object[]) => createServer((req, res) => {
  asked.push(`${app} ${req.url} ${req.headers['x-api-key']}`)
  if (app === 'sonarr' && sonarrDown) return void res.writeHead(503).end()
  res.end(JSON.stringify(answer()))
})
const today = () => Math.round((Date.now() - NOW) / DAY)
const radarr = answering('radarr', () => [{ title: 'Film', tmdbId: 603, digitalRelease: `${date(today() + 3)}T00:00:00Z` }])
const sonarr = answering('sonarr', () => [episode(today() + 2, 2, 5, 'The one')])
for (const server of [radarr, sonarr]) await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
const urlOf = (server: typeof radarr) => `http://127.0.0.1:${(server.address() as AddressInfo).port}`
Object.assign(process.env, {
  ARRMY_DB: join(dir, 'arrmy.db'), SESSION_SECRET: 'x'.repeat(32), ADMIN_USERNAME: 'Boss', ADMIN_PASSWORD: 'first password',
  RADARR_URL: urlOf(radarr), SONARR_URL: urlOf(sonarr), RADARR_API_KEY: 'r', SONARR_API_KEY: 's', PUBLIC_DOMAIN: '',
})
await adminReady()
await createRequester('Boss', 'mum', 'mums password')
const mum = listAccounts().find((a) => a.username === 'mum') as Account
after(() => {
  radarr.close()
  sonarr.close()
  db().close()
  rmSync(dir, { recursive: true })
})

const feed = (token: string) => GET(new Request('https://x/'), { params: Promise.resolve({ token }) })

test('a movie is on the earliest day it can be downloaded inside the window, never the cinema day', () => {
  const movie = (tmdbId: number, more: object) => ({ title: `Film ${tmdbId}`, tmdbId, inCinemas: noon(1), ...more })
  const entries = upcomingEntries([
    movie(1, { digitalRelease: noon(9), physicalRelease: noon(4) }),
    movie(2, { digitalRelease: noon(-40), physicalRelease: noon(6) }),
    movie(3, {}),
    movie(4, { digitalRelease: noon(30) }),
    movie(5, { digitalRelease: `${date(0)}T00:00:00Z` }),
  ], [], NOW, 30)
  assert.deepEqual(entries.map((e) => [e.externalId, e.day, e.detail]), [
    [5, date(0), 'Digital release'], [1, date(4), 'Disc release'], [2, date(6), 'Disc release'],
  ])
})

test('the episodes of one show on one day are one entry, sorted by time', () => {
  const entries = upcomingEntries([], [
    episode(2, 2, 7), episode(2, 2, 5), episode(2, 2, 6), episode(1, 1, 3, 'A, b'), episode(3, 1, 1), episode(3, 1, 4),
    episode(4, 1, 10), episode(4, 2, 1), episode(2, 0, 2, 'Extra', 9), episode(-1, 1, 1), episode(30, 1, 1),
    { seasonNumber: 1, episodeNumber: 1, series: { title: 'No date', tvdbId: 8 } },
  ], NOW, 30)
  assert.deepEqual(entries.map((e) => [e.day, e.externalId, e.detail]), [
    [date(1), 5, 'Season 1, episode 3: A, b'],
    [date(2), 5, 'Season 2, episodes 5 to 7'],
    [date(2), 9, 'Specials, episode 2: Extra'],
    [date(3), 5, 'Season 1, episodes 1 and 4'],
    [date(4), 5, 'Season 1, episode 10; Season 2, episode 1'],
  ])
})

test('a hostile title stays inside its SUMMARY, and lines are folded at 75 octets with CRLF', () => {
  const entry: Entry = { day: '2027-01-05', at: 0, title: `Bad\\, ; title\r\nEND:VCALENDAR\rX\u0007 ${'é€🎬'.repeat(40)}`, detail: 'Digital release', mediaType: 'movie', externalId: 603 }
  const ics = toIcs([entry], NOW)
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:'))
  assert.ok(ics.endsWith('END:VEVENT\r\nEND:VCALENDAR\r\n'))
  assert.doesNotMatch(ics.replaceAll('\r\n', ''), /[\r\n]/)
  for (const line of ics.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75, line)
  const lines = ics.replaceAll('\r\n ', '').split('\r\n')
  assert.equal(lines.filter((l) => l === 'END:VCALENDAR').length, 1)
  assert.ok(lines.includes(`SUMMARY:Bad\\\\\\, \\; title\\nEND:VCALENDAR\\nX ${'é€🎬'.repeat(40)} - Digital release`))
  assert.ok(lines.includes('UID:movie-603-2027-01-05@arrmy'))
  assert.ok(lines.includes('DTSTART;VALUE=DATE:20270105'))
  assert.match(ics, /\r\nDTSTAMP:\d{8}T\d{6}Z\r\n/)
})

test('a token is shown once and only its hash is kept; a new one, removing and deleting the account end it', async () => {
  const first = newCalendarToken(mum)
  assert.match(first, /^[\w-]{43}$/)
  assert.equal(await isCalendarToken(first), true)
  const second = newCalendarToken(mum)
  assert.deepEqual([await isCalendarToken(first), await isCalendarToken(second)], [false, true])
  const kept = JSON.stringify([auditLog(), db().prepare('SELECT * FROM calendar_tokens').all().map((r) => Object.values(r).map(String))])
  assert.ok(!kept.includes(second) && kept.includes('Calendar link made'))
  removeCalendar(mum)
  assert.deepEqual([await isCalendarToken(second), calendarMadeAt(mum.id)], [false, undefined])

  await createRequester('Boss', 'dad', 'dads password')
  const dad = listAccounts().find((a) => a.username === 'dad')!, his = newCalendarToken(dad)
  assert.equal((await feed(`${his}.ics`)).status, 200)
  deleteRequester('Boss', dad.id)
  assert.equal((await feed(`${his}.ics`)).status, 404)
})

test('the feed: both apps, no names, and a bare 404 for anything else', async () => {
  forgetUpcoming()
  asked.length = 0
  const token = newCalendarToken(mum), answer = await feed(`${token}.ics`)
  assert.deepEqual([answer.status, answer.headers.get('content-type'), answer.headers.get('cache-control')], [200, 'text/calendar; charset=utf-8', 'private, max-age=600'])
  const text = (await answer.text()).replaceAll('\r\n ', '')
  assert.match(text, /SUMMARY:Show 5 - Season 2\\, episode 5: The one\r\n/)
  assert.match(text, /SUMMARY:Film - Digital release\r\n/)
  assert.doesNotMatch(text, /mum|boss/i)
  await feed(`${token}.ics`)
  assert.equal(asked.length, 2) // kept for 10 minutes
  assert.match(asked.sort().join('\n'), /^radarr \/api\/v3\/calendar\?start=[^&]+&end=[^&]+&unmonitored=false r\nsonarr \/api\/v3\/calendar\?start=[^&]+&end=[^&]+&unmonitored=false&includeSeries=true s$/)
  for (const bad of [token, `${token}.txt`, `${token}x.ics`, `${'a'.repeat(43)}.ics`, '.ics', `../${token}.ics`]) {
    const refused = await feed(bad)
    assert.deepEqual([refused.status, await refused.text()], [404, ''], bad)
  }
})

test('one app down: the other\'s entries and a note naming it', async (t) => {
  forgetUpcoming()
  sonarrDown = true
  t.mock.method(console, 'error', () => {})
  const { entries, notes } = await upcoming()
  assert.deepEqual([entries.map((e) => e.title), notes], [['Film'], ['Sonarr is not answering, so TV shows are missing here.']])
})

test('only the feed\'s own paths open without a session', () => {
  const status = (path: string) => proxy(new NextRequest(`http://arrmy.lan${path}`)).status
  assert.equal(status('/api/calendar/abc.ics'), 200)
  for (const path of ['/api/calendar', '/api/calendars/abc.ics', '/api/calendar/../upload']) assert.equal(status(path), 401, path)
  assert.equal(status('/upcoming'), 303)
})

test('the Account page\'s action shows the full address, which works', async () => {
  const { calendarAction, removeCalendarAction } = await import('../src/app/account/actions.ts')
  const { signIn } = await import('../src/lib/accounts.ts')
  const { sign } = await import('../src/lib/auth/rules.ts')
  const session = (await signIn('mum', 'mums password', { ip: '192.168.16.20', tunnel: false })) as { session: string }
  jar = { value: sign('session', session.session, 'x'.repeat(32)) }
  const said = await calendarAction()
  const [, token] = /http:\/\/arrmy\.lan:7654\/api\/calendar\/([\w-]{43})\.ics$/.exec(said) ?? []
  assert.ok(token, said)
  assert.equal((await feed(`${token}.ics`)).status, 200)
  process.env.PUBLIC_DOMAIN = 'example.com'
  assert.match(await calendarAction(), /https:\/\/arrmy\.example\.com\/api\/calendar\/[\w-]{43}\.ics$/)
  await removeCalendarAction()
  assert.equal(calendarMadeAt(mum.id), undefined)
})
