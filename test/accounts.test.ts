import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, test } from 'node:test'
import {
  createRequester, createSession, deleteRequester, deleteSession, listAccounts, resetPassword, sessionAccount, signIn, syncAdmin,
} from '../src/lib/accounts.ts'
import { auditLog } from '../src/lib/audit.ts'
import { MAX_ATTEMPTS, MAX_TUNNEL_CHECKS, SESSION_LIFETIME } from '../src/lib/auth/rules.ts'
import { db } from '../src/lib/db.ts'

const dir = mkdtempSync(join(tmpdir(), 'arrmy-'))
process.env.ARRMY_DB = join(dir, 'arrmy.db')
const setAdmin = (username: string, password: string) => {
  process.env.ADMIN_USERNAME = username
  process.env.ADMIN_PASSWORD = password
  return syncAdmin()
}

beforeEach(async () => {
  db().exec('DELETE FROM accounts; DELETE FROM sign_in_attempts; DELETE FROM audit_log')
  await setAdmin('Boss', 'first password')
})
after(() => {
  db().close()
  rmSync(dir, { recursive: true })
})

const wan = { ip: '203.0.113.9', tunnel: true }
const lan = { ip: '192.168.16.20', tunnel: false }
const enter = async (username: string, password: string, client = wan, device?: string) => {
  const result = await signIn(username, password, client, device)
  return 'session' in result ? result.session : undefined
}
const idOf = (username: string) => listAccounts().find((a) => a.username === username)!.id

test('the Admin follows the environment', async () => {
  const session = (await enter('boss', 'first password'))!
  const { id } = sessionAccount(session)!
  await syncAdmin()
  assert.deepEqual(sessionAccount(session), { id, username: 'Boss', role: 'admin' }) // nothing changed

  await setAdmin('Chief', 'second password')
  assert.equal(sessionAccount(session), null)
  assert.equal(await enter('Boss', 'first password'), undefined)
  assert.equal(await enter('Chief', 'first password'), undefined)
  assert.equal(sessionAccount((await enter('Chief', 'second password'))!)?.id, id)
  assert.equal(listAccounts().length, 1)
})

test('an unset, weak or taken Admin login switches the Admin off, and comes back when fixed', async () => {
  await createRequester('Boss', 'sam', 'sams password')
  for (const [username, password] of [['', ''], ['Boss', 'short'], ['Sam', 'first password']]) {
    const session = (await enter('Boss', 'first password'))!
    await setAdmin(username, password)
    assert.equal(sessionAccount(session), null)
    assert.equal(await enter('Boss', 'first password'), undefined)
    assert.equal(await enter('Boss', ''), undefined)
    await setAdmin('Boss', 'first password')
  }
  assert.ok(await enter('Boss', 'first password'))
})

test('Requesters: create, reset, delete; the Admin cannot be reset or deleted here', async () => {
  assert.ok(await createRequester('Boss', 'x', 'sams password'))
  assert.ok(await createRequester('Boss', 'sam', 'short'))
  assert.equal(await createRequester('Boss', 'sam', 'sams password'), undefined)
  assert.ok(await createRequester('Boss', 'SAM', 'other password'))
  assert.ok(await createRequester('Boss', 'boss', 'other password'))
  const id = idOf('sam')

  const old = (await enter('Sam', 'sams password'))!
  assert.equal(sessionAccount(old)?.role, 'requester')
  assert.equal(await resetPassword('Boss', id, 'a new password'), undefined)
  assert.equal(sessionAccount(old), null)
  assert.equal(await enter('sam', 'sams password'), undefined)

  const next = (await enter('sam', 'a new password'))!
  assert.equal(deleteRequester('Boss', id), undefined)
  assert.equal(sessionAccount(next), null)
  assert.equal(await enter('sam', 'a new password'), undefined)
  assert.ok(await resetPassword('Boss', id, 'a new password'))

  assert.ok(deleteRequester('Boss', idOf('Boss')))
  assert.ok(await resetPassword('Boss', idOf('Boss'), 'a new password'))
  await createRequester('Boss', 'new', 'some password')
  assert.notEqual(idOf('new'), id)
})

test('sessions expire, renew while used, and end on sign-out', () => {
  const { id, password_hash } = db().prepare('SELECT * FROM accounts').get() as { id: number; password_hash: string }
  const start = Date.now(), half = SESSION_LIFETIME / 2
  const used = createSession(id, password_hash, start)!, idle = createSession(id, password_hash, start)!
  assert.ok(sessionAccount(used, start + half))
  assert.ok(sessionAccount(used, start + SESSION_LIFETIME))
  assert.equal(sessionAccount(idle, start + SESSION_LIFETIME), null)
  deleteSession(used)
  assert.equal(sessionAccount(used, start), null)
  assert.equal(createSession(id, 'a hash replaced during sign-in'), undefined)
})

test('lockout: parallel guesses count, the tunnel and the LAN lock apart, a known browser stays open', async () => {
  const guesses = await Promise.all(Array.from({ length: MAX_ATTEMPTS + 5 }, (_, i) =>
    signIn('Boss', 'wrong', { ip: `198.51.100.${i}`, tunnel: false })))
  assert.equal(guesses.filter((g) => 'problem' in g && g.problem.startsWith('Too many')).length, 5)
  assert.equal(await enter('Boss', 'first password', lan), undefined)
  assert.ok(await enter('Boss', 'first password', wan))
  assert.ok(await enter('Boss', 'first password', lan, 'known'))
  assert.equal(auditLog().filter((row) => row.action === 'Sign-in failed').length, MAX_ATTEMPTS)
  assert.equal(auditLog().some((row) => row.detail?.includes('"locked":true')), true)

  db().prepare('UPDATE sign_in_attempts SET at = at - 900001').run()
  assert.ok(await enter('Boss', 'first password', lan))
})

test('busy: only unknown browsers on the internet are capped, before anything is counted', async () => {
  const flood = Array.from({ length: MAX_TUNNEL_CHECKS + 4 }, (_, i) => signIn(`nobody${i}`, 'wrong', { ip: `198.51.100.${i}`, tunnel: true }))
  const others = [enter('Boss', 'first password', lan), enter('Boss', 'first password', wan, 'known')]
  const answers = await Promise.all(flood)
  assert.equal(answers.filter((a) => 'problem' in a && a.problem.startsWith('Arrmy is busy')).length, 4)
  assert.ok((await Promise.all(others)).every(Boolean))
  assert.equal(db().prepare('SELECT count(*) AS n FROM sign_in_attempts').get()!.n, MAX_TUNNEL_CHECKS * 2)
  assert.ok(await enter('Boss', 'first password')) // the places are given back
})

test('failures on unknown usernames: the name is not kept, and a flood is counted instead of written out', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 120_000 }) // a fresh minute, whatever ran before
  for (let i = 0; i < 25; i++) await signIn(`my secret password ${i}`, 'wrong', { ip: `198.51.100.${i}`, tunnel: true })
  const rows = auditLog().filter((row) => row.action === 'Sign-in failed')
  assert.equal(rows.length, 10)
  assert.equal(rows[0].detail, '{"username":"(unknown)","ip":"198.51.100.9","more":15}')
})

test('one address guessing many usernames is locked, and unknown usernames answer the same', async () => {
  const answers = []
  for (let i = 0; i <= MAX_ATTEMPTS; i++) answers.push(await signIn(i ? `nobody${i}` : 'Boss', 'wrong', wan))
  assert.deepEqual(answers[1], answers[0])
  assert.match((answers.at(-1) as { problem: string }).problem, /^Too many/)
})

test('the audit log names who did what and holds no passwords', async () => {
  await createRequester('Boss', 'sam', 'sams password')
  await enter('sam', 'not my password')
  const session = (await enter('sam', 'sams password'))!
  const log = auditLog()
  assert.deepEqual(log.slice(0, 3).map(({ actor, action, detail }) => [actor, action, detail]), [
    ['sam', 'Signed in', '{"ip":"203.0.113.9"}'],
    ['arrmy', 'Sign-in failed', '{"username":"sam","ip":"203.0.113.9"}'],
    ['Boss', 'Account created', '{"username":"sam"}'],
  ])
  assert.equal(auditLog(1).length, 1)
  for (const secret of ['password"', 'sams password', 'not my', session]) assert.equal(JSON.stringify(log).includes(secret), false)
})
