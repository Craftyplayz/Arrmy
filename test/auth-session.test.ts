import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, test } from 'node:test'
import { createRequester, listAccounts, resetPassword, sessionAccount } from '../src/lib/accounts.ts'
import { db } from '../src/lib/db.ts'
import { httpsUrl, unsign } from '../src/lib/auth/rules.ts'

// Next's request functions only work inside its server: stand-ins for one browser and one request.
type Cookie = { value: string; options?: { secure: boolean; httpOnly: boolean; sameSite: string } }
const jar = new Map<string, Cookie>()
let headers = new Headers()
const fakes = {
  cookies: async () => ({
    get: (name: string) => jar.get(name),
    set: (name: string, value: string, options: Cookie['options']) => jar.set(name, { value, options }),
    delete: (name: string) => jar.delete(name),
  }),
  headers: async () => headers,
  redirect: (to: string) => { throw new Error(`redirect ${to}`) },
  notFound: () => { throw new Error('not found') },
  refresh: () => {},
}
Object.assign(globalThis, { fakes })
registerHooks({
  resolve: (specifier, context, next) => /^next\/(headers|navigation|cache)$/.test(specifier)
    ? { url: `data:text/javascript,export const { ${Object.keys(fakes)} } = globalThis.fakes`, shortCircuit: true }
    : next(specifier, context),
})
const { accountOrRefusal, endSession, requireAdmin, startSession } = await import('../src/lib/auth/session.ts')
const actions = await import('../src/app/admin/accounts/actions.ts')

const dir = mkdtempSync(join(tmpdir(), 'arrmy-'))
const secret = 'x'.repeat(32)
Object.assign(process.env, { ARRMY_DB: join(dir, 'arrmy.db'), SESSION_SECRET: secret, ADMIN_USERNAME: 'Boss', ADMIN_PASSWORD: 'first password' })
Object.assign(process.env, { ABS_URL: 'http://127.0.0.1:1', KAVITA_URL: 'http://127.0.0.1:1' }) // nothing there: the Arrmy account must work without them

beforeEach(async () => {
  process.env.SESSION_SECRET = secret
  jar.clear()
  headers = new Headers({ 'x-forwarded-for': '192.168.16.20', 'x-forwarded-proto': 'http' })
  db().exec("DELETE FROM accounts WHERE role = 'requester'; DELETE FROM sessions; DELETE FROM sign_in_attempts")
  await createRequester('Boss', 'sam', 'sams password')
})
after(() => {
  db().close()
  rmSync(dir, { recursive: true })
})
const sessions = () => db().prepare('SELECT count(*) AS n FROM sessions').get()!.n

test('cookies: Secure through the tunnel and over https, not on the plain LAN port', async () => {
  for (const [request, secure] of [
    [{ 'x-forwarded-proto': 'http' }, false],
    [{ 'x-forwarded-proto': 'https' }, true],
    [{ 'cf-connecting-ip': '203.0.113.9', 'x-forwarded-proto': 'https' }, true],
    [{ 'cf-connecting-ip': '203.0.113.9', 'x-forwarded-proto': 'http' }, true],
  ] as const) {
    headers = new Headers(request)
    assert.equal(await startSession('Boss', 'first password'), undefined)
    for (const name of ['arrmy_session', 'arrmy_device']) {
      const { httpOnly, sameSite, secure: got } = jar.get(name)!.options!
      assert.deepEqual({ httpOnly, sameSite, got }, { httpOnly: true, sameSite: 'lax', got: secure }, JSON.stringify(request))
    }
  }
})

test('plain http through the tunnel goes to https; the LAN does not', () => {
  const from = (extra: Record<string, string>) => httpsUrl(new Headers({ host: 'arrmy.example.com', ...extra }), '/a?b=c')
  assert.equal(from({ 'cf-connecting-ip': '203.0.113.9', 'x-forwarded-proto': 'http' }), 'https://arrmy.example.com/a?b=c')
  assert.equal(from({ 'cf-connecting-ip': '203.0.113.9', 'x-forwarded-proto': 'https' }), undefined)
  assert.equal(from({ 'x-forwarded-proto': 'http' }), undefined)
})

test('a missing or short SESSION_SECRET switches sign-in off', async () => {
  await startSession('Boss', 'first password')
  for (const bad of ['', 'x'.repeat(31)]) {
    process.env.SESSION_SECRET = bad
    assert.match((await startSession('Boss', 'first password'))!, /SESSION_SECRET is not set or is shorter/)
    await assert.rejects(requireAdmin(), /redirect \/sign-in/)
  }
})

test('signing in again ends the old session, and signing out ends the new one', async () => {
  await startSession('Boss', 'first password')
  const old = unsign('session', jar.get('arrmy_session')!.value, secret)!
  assert.ok(sessionAccount(old))
  await startSession('sam', 'wrong password')
  assert.ok(sessionAccount(old))
  await startSession('sam', 'sams password')
  assert.equal(sessionAccount(old), null)
  assert.equal(sessions(), 1)
  await endSession()
  assert.equal(sessions(), 0)
  assert.equal(jar.has('arrmy_session'), false)
})

test('a device cookie skips the lock until the password is reset', async () => {
  await startSession('sam', 'sams password')
  const lock = () => {
    const add = db().prepare("INSERT INTO sign_in_attempts VALUES ('username:lan:sam', ?)")
    for (let i = 0; i < 10; i++) add.run(Date.now())
  }
  lock()
  assert.equal(await startSession('sam', 'sams password'), undefined)
  await resetPassword('Boss', listAccounts().find((a) => a.username === 'sam')!.id, 'a new password')
  assert.match((await startSession('sam', 'a new password'))!, /^Too many/)
})

test('the Admin actions refuse a Requester and a signed-out visitor', async () => {
  const id = String(listAccounts().find((a) => a.username === 'sam')!.id)
  const form = (fields: Record<string, string>) => {
    const data = new FormData()
    for (const name in fields) data.set(name, fields[name])
    return data
  }
  const all = [
    () => actions.createAction(undefined, form({ username: 'kim', password: 'kims password' })),
    () => actions.resetAction(undefined, form({ id, password: 'other password' })),
    () => actions.deleteAction(undefined, form({ id })),
  ]
  const state = () => db().prepare('SELECT * FROM accounts').all()
  const before = state()
  for (const action of all) await assert.rejects(action(), /redirect \/sign-in/)
  await startSession('sam', 'sams password')
  for (const action of all) await assert.rejects(action(), /not found/)
  assert.deepEqual(state(), before)
  const get = new Request('http://x/')
  assert.equal((await accountOrRefusal(get, 'admin') as Response).status, 403)

  await startSession('Boss', 'first password')
  assert.match((await all[0]())!, /^Account created\. Audiobookshelf: not made: .* Kavita: not made: /)
  assert.match((await all[1]())!, /^Password changed\. Audiobookshelf: not made: .* Kavita: not made: /)
  assert.equal(await all[2](), 'Account deleted. Audiobookshelf: none made. Kavita: none made.')
  assert.deepEqual(listAccounts().map((a) => a.username), ['Boss', 'kim'])
})
