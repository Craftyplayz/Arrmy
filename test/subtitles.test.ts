import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { Account } from '../src/lib/accounts.ts'
import { audit, auditLog } from '../src/lib/audit.ts'
import { db } from '../src/lib/db.ts'
import { allSteps } from '../src/lib/requests/store.ts'
import { chooseProfile, haveWords, type Profile } from '../src/lib/requests/subtitlerules.ts'
import { askForSubtitles, subtitlesOf } from '../src/lib/requests/subtitles.ts'

const NAMES: Record<string, string> = { en: 'English', de: 'German', fr: 'French', es: 'Spanish', nl: 'Dutch' }
const nameOf = (code: string) => NAMES[code]
const item = (language: string, forced = 'False') => ({ id: 1, language, hi: 'False', forced, audio_exclude: 'False', audio_only_include: 'False' })
const profile = (profileId: number, languages: string[], more: Partial<Profile> = {}): Profile =>
  ({ profileId, name: languages.map(nameOf).join(' + '), cutoff: null, items: languages.map((l) => item(l)), ...more })

test('a profile of the same languages is reused, else one is made beside the others', () => {
  const english = profile(1, ['en']), both = profile(2, ['de', 'en'])
  assert.deepEqual(chooseProfile([english, both], 1, 'de', nameOf), { profileId: 2 })
  assert.deepEqual(chooseProfile([english, both], 2, 'de', nameOf), { profileId: 2 }) // already has it
  assert.deepEqual(chooseProfile([english, both], null, 'en', nameOf), { profileId: 1 })
  const made = chooseProfile([english, both], 2, 'fr', nameOf) as { profileId: number; create: Profile }
  assert.deepEqual([made.profileId, made.create.name, made.create.items.map((i) => [i.id, i.language])], [3, 'German + English + French', [[1, 'de'], [2, 'en'], [3, 'fr']]])
  // one with forced German only, a cutoff or a filter is not the same
  for (const other of [profile(2, ['en'], { items: [item('en'), item('de', 'True')] }), profile(2, ['en', 'de'], { cutoff: 1 }), profile(2, ['en', 'de'], { mustContain: ['x'] })]) {
    assert.equal((chooseProfile([english, other], 1, 'de', nameOf) as { profileId: number }).profileId, 3)
  }
})

test('English and at most 3 others; a special profile is left alone', () => {
  const full = profile(1, ['en', 'de', 'fr', 'es'])
  assert.match((chooseProfile([full], 1, 'nl', nameOf) as { refusal: string }).refusal, /at most 3 other languages/)
  assert.deepEqual(chooseProfile([full], 1, 'de', nameOf), { profileId: 1 })
  assert.match((chooseProfile([profile(1, ['en'], { profileType: 'enhanced' })], 1, 'de', nameOf) as { refusal: string }).refusal, /Admin/)
})

test('the words for what a title has', () => {
  assert.equal(haveWords([[{ code2: 'en' }, { code2: 'de', forced: true }, { code2: 'en' }]], nameOf), 'English, German (forced)')
  assert.equal(haveWords([[{ code2: 'en' }], [{ code2: 'en' }, { code2: 'de' }], []], nameOf, true), 'English (2 of 3 episodes), German (1 of 3 episodes)')
  assert.equal(haveWords([[]], nameOf), '')
})

const dir = mkdtempSync(join(tmpdir(), 'arrmy-subtitles-'))
const sent: string[] = []
const server = createServer(async (req, res) => {
  let body = ''
  for await (const chunk of req) body += chunk
  const url = req.url!.replace('/api', '')
  if (req.method !== 'GET') {
    sent.push(`${req.method} ${url} ${decodeURIComponent(body)}`)
    return void res.writeHead(204).end()
  }
  const answer = url === '/system/languages' ? Object.entries(NAMES).map(([code2, name]) => ({ code2, name, enabled: code2 === 'en' }))
    : url === '/system/languages/profiles' ? [profile(1, ['en'])]
    : url === '/movies?radarrid%5B%5D=7' ? { data: [{ profileId: 1, subtitles: [{ code2: 'en' }] }] }
    : { data: [] }
  res.end(JSON.stringify(answer))
})
await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
Object.assign(process.env, { ARRMY_DB: join(dir, 'arrmy.db'), BAZARR_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, BAZARR_API_KEY: 'b' })
const add = db().prepare("INSERT INTO requests (media_type, external_id, title, app_id, requested_by, requested_at, asked_at) VALUES (?, ?, 'T', ?, 'mum', 1, 1)")
const id = (type: string, externalId: number, appId: number | null) => Number(add.run(type, externalId, appId).lastInsertRowid)
const film = id('movie', 603, 7), unknown = id('movie', 604, 8), book = id('ebook', 605, 7), waiting = id('movie', 606, null)
const mum = { username: 'mum', role: 'requester' } as Account
after(() => {
  server.close()
  db().close()
  rmSync(dir, { recursive: true })
})

test('asking enables the language, saves the profile, assigns it and starts the search', async () => {
  assert.equal((await subtitlesOf('movie', 7)).have, 'English')
  assert.equal(await askForSubtitles(mum, film, 'de'), 'Asked for subtitles in German. Bazarr is searching for them now.')
  assert.equal(sent.length, 3)
  const [path, form] = [sent[0].slice(0, sent[0].indexOf(' ', 5)), new URLSearchParams(sent[0].slice(sent[0].indexOf(' ', 5) + 1))]
  assert.equal(path, 'POST /system/settings')
  assert.deepEqual(form.getAll('languages-enabled'), ['en', 'de'])
  assert.deepEqual(JSON.parse(form.get('languages-profiles')!).map((p: Profile) => p.profileId), [1, 2])
  assert.deepEqual(sent.slice(1), ['POST /movies radarrid=7&profileid=2', 'PATCH /movies radarrid=7&action=search-missing'])
  assert.deepEqual(allSteps(film).map((s) => s.label), ['Subtitles in German were asked for'])
  assert.equal(auditLog()[0].actor, 'mum')
})

test('nothing is written for a code Bazarr does not list, or a title it cannot be asked for', async () => {
  sent.length = 0
  for (const [request, code] of [[film, 'xx'], [film, 'German'], [film, null], [book, 'de'], [waiting, 'de'], [unknown, 'de'], [9999, 'de']] as const) {
    assert.doesNotMatch(await askForSubtitles(mum, request, code), /^Asked/)
  }
  assert.deepEqual(sent, [])
})

test('the eleventh ask of a day is refused before anything is written', async () => {
  sent.length = 0
  for (let n = 0; n < 10; n++) audit('mum', 'Asked for subtitles')
  assert.match(await askForSubtitles(mum, film, 'fr'), /limit/)
  assert.deepEqual(sent, [])
})
