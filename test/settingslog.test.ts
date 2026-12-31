import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, test } from 'node:test'
import { db } from '../src/lib/db.ts'
import { compareSettings, settingsChanges } from '../src/lib/settingslog/index.ts'
import { READERS } from '../src/lib/settingslog/read.ts'
import { flatten } from '../src/lib/settingslog/rules.ts'

const dir = mkdtempSync(join(tmpdir(), 'arrmy-'))
Object.assign(process.env, { ARRMY_DB: join(dir, 'arrmy.db'), SESSION_SECRET: 's' })
after(() => {
  db().close()
  rmSync(dir, { recursive: true })
})
beforeEach(() => db().exec('DELETE FROM settings_changes; DELETE FROM settings_snapshots'))

const round = (settings: unknown, now = Date.now()) => compareSettings({ radarr: async () => settings }, now)
const rows = () => settingsChanges(1000).map(({ path, old, new: to }) => [path, old, to]).reverse()

test('flatten keys lists by name, so reordering and new ids are not changes', () => {
  const a = { id: 1, name: 'A', fields: [{ name: 'minimumSeeders', value: 1, helpText: 'x' }] }
  const b = { id: 2, name: 'B', fields: [] }
  const flat = flatten({ indexer: [a, b], rootfolder: [{ path: '/data', freeSpace: 5 }] }, 's')
  assert.equal(flat['indexer/A/fields/minimumSeeders'], '1')
  assert.equal(flat['rootfolder//data/path'], '"/data"')
  assert.deepEqual(flatten({ indexer: [{ ...b, id: 9 }, a], rootfolder: [{ path: '/data', freeSpace: 6 }] }, 's'), flat)
})

test('the order of quality profile items counts', () => {
  const items = [{ quality: { name: 'HDTV' } }, { quality: { name: 'WEB' } }]
  assert.notDeepEqual(flatten({ items }, 's'), flatten({ items: [...items].reverse() }, 's'))
})

test('no stored column can hold a secret, and a changed secret is still noticed', async () => {
  const settings = (n: number) => {
    const s = (where: string) => `FAKESECRET-${where}-${n}`
    return {
      'config/host': { apiKey: s('apikey'), password: s('pw'), sslCertPassword: s('ssl'), passwordSalt: s('salt') },
      indexer: [{ name: 'T', fields: [
        { name: 'passkey', value: s('passkey') },
        { name: 'user', value: s('user'), privacy: 'userName' },
        { name: 'baseUrl', value: `https://bob:${s('userinfo')}@host.example/x?auth=${s('query')}`, privacy: 'normal' },
      ] }],
      preferences: {
        web_ui_password_pbkdf2: s('pbkdf2'), email_pwd: s('pwd'), web_ui_custom_http_headers: `Authorization: ${s('header')}`,
        add_trackers: `udp://t.example/announce\nhttps://t.example/announce/${s('announce')}\nhttps://t.example/${s('pk').replaceAll('-', '')}/announce`,
        autorun_program: `run.sh --apikey=${s('arg')}`,
        webHookUrl: s('hook'),
        nested: { credentials: { a: s('nested') } },
      },
      notifications: { providers: [{ name: 'd', url: `discord://123/${s('apprise')}` }, { name: 'e', url: `https://discord.com/api/webhooks/1/${s('webhook')}` }] },
    }
  }
  await round(settings(1))
  await round(settings(2))
  const stored = JSON.stringify([db().prepare('SELECT * FROM settings_snapshots').all(), db().prepare('SELECT * FROM settings_changes').all()])
  assert.doesNotMatch(stored, /FAKESECRET/)
  const changed = new Map(rows().map(([path, old, to]) => [path, [old, to]]))
  assert.deepEqual(changed.get('config/host/apiKey'), ['(hidden)', '(hidden)'])
  assert.deepEqual(changed.get('indexer/T/fields/passkey'), ['(hidden)', '(hidden)'])
  assert.equal(changed.get('indexer/T/fields/baseUrl')![1], '"https://(hidden)@host.example/x?(hidden)"')
  assert.equal(changed.size, 16)
})

test('the first read is silent; then a change, an add and a remove are stored', async () => {
  await round({ preferences: { up_limit: 1, listen_port: 5 } })
  assert.deepEqual(rows(), [])
  await round({ preferences: { up_limit: 2, dht: true } })
  assert.deepEqual(rows(), [['preferences/dht', null, 'true'], ['preferences/listen_port', '5', null], ['preferences/up_limit', '1', '2']])
})

test('an app that is down is skipped and keeps its snapshot; the others go on', async (t) => {
  t.mock.method(console, 'error', () => {})
  const up = (n: number) => ({ sonarr: async () => ({ a: n }) })
  await compareSettings({ radarr: async () => ({ a: 1 }), ...up(1) })
  await compareSettings({ radarr: async () => { throw new Error('ECONNREFUSED') }, ...up(2) })
  await compareSettings({ radarr: async () => ({ a: 1 }), ...up(2) })
  assert.deepEqual(settingsChanges().map((c) => c.app), ['sonarr'])
})

test('more than 500 changes in a round become one row', async () => {
  const many = (v: number) => Object.fromEntries(Array.from({ length: 501 }, (_, i) => [`s${i}`, v]))
  await round(many(1))
  await round(many(2))
  assert.deepEqual(rows(), [['(many)', null, '501 settings changed']])
})

test('changes are kept 90 days', async () => {
  const day = 24 * 3600_000, start = 1_000 * day
  await round({ a: 1 }, start)
  await round({ a: 2 }, start)
  await round({ a: 2 }, start + 89 * day)
  assert.equal(rows().length, 1)
  await round({ a: 2 }, start + 91 * day)
  assert.equal(rows().length, 0)
})

test('every reader asks its app and refuses an answer that is no settings', async (t) => {
  Object.assign(process.env, Object.fromEntries(['RADARR', 'SONARR', 'LIDARR', 'PROWLARR', 'QBIT', 'BAZARR', 'SABNZBD', 'MANGARR', 'KAPOWARR'].map((a) => [`${a}_URL`, `http://${a.toLowerCase()}.test`])))
  const asked: string[] = []
  let answer = () => new Response('{"config":{"misc":{},"servers":[],"categories":[]},"result":[],"state":"ready","stores":[],"sites":[]}')
  t.mock.method(globalThis, 'fetch', async (url: string) => (asked.push(new URL(url).host + new URL(url).pathname), answer()))
  for (const read of Object.values(READERS)) await read()
  for (const path of ['radarr.test/api/v3/config/naming', 'lidarr.test/api/v1/metadataprofile', 'prowlarr.test/api/v1/appprofile', 'qbit.test/api/v2/app/preferences', 'bazarr.test/api/system/settings', 'sabnzbd.test/api', 'mangarr.test/api/v1/settings', 'mangarr.test/api/v1/suwayomi', 'kapowarr.test/api/settings']) {
    assert.ok(asked.includes(path), path)
  }
  answer = () => new Response('<html>sign in</html>')
  for (const [app, read] of Object.entries(READERS)) await assert.rejects(read(), app)
})
