import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, test } from 'node:test'
import { createRequester, deleteRequester, listAccounts } from '../src/lib/accounts.ts'
import { auditLog } from '../src/lib/audit.ts'
import { db } from '../src/lib/db.ts'
import { shareAccount, sharedAccounts, unshareAccount } from '../src/lib/shared-accounts/index.ts'

const dir = mkdtempSync(join(tmpdir(), 'arrmy-shared-'))
Object.assign(process.env, { ARRMY_DB: join(dir, 'arrmy.db'), ADMIN_USERNAME: 'Boss', ADMIN_PASSWORD: 'boss password', ABS_API_KEY: 'abs-key' })

type AbsUser = { id: string; username: string; password: string; [key: string]: unknown }
type Member = { id: number; username: string; email: string; isPending: boolean; password?: string; invite?: Record<string, unknown> }
let answerWith: unknown // what a failing call answers, instead of repeating the request
let abs: AbsUser[], members: Member[], libraries: { id: number }[], writes: string[], failing: string, nextId: number
const TOKEN = 'a+b/c=='
const link = (m: Member) => `registration/confirm-email?token=${encodeURIComponent(TOKEN)}&email=${m.email}`

async function serve(answer: (req: IncomingMessage, path: string, json: any) => [number, unknown?]) {
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (d) => (body += d)).on('end', () => {
      const path = `${req.method} ${req.url}`
      if (req.method !== 'GET' && !path.endsWith('/login')) writes.push(path)
      const [status, json] = failing && path.includes(failing) ? [500, answerWith ?? `broken: ${body}`] : answer(req, path, body && JSON.parse(body))
      res.writeHead(status).end(typeof json === 'string' ? json : JSON.stringify(json))
    })
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  after(() => server.close())
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

process.env.ABS_URL = await serve((req, path, json) => {
  if (req.headers.authorization !== 'Bearer abs-key') return [401]
  if (path === 'GET /api/users') return [200, { users: abs.map(({ id, username }) => ({ id, username })) }]
  if (path === 'POST /api/users') {
    abs.push({ ...json, id: `abs-${++nextId}` })
    return [200, { user: { id: `abs-${nextId}`, username: json.username } }]
  }
  const gone = abs.findIndex((u) => path === `DELETE /api/users/${u.id}`)
  if (gone >= 0) return abs.splice(gone, 1) && [200, { success: true }]
  const user = abs.find((u) => path === `PATCH /api/users/${u.id}`)
  if (!user) return [404]
  assert.deepEqual(Object.keys(json), ['password'])
  user.password = json.password
  return [200, { success: true }]
})

process.env.KAVITA_URL = await serve((req, path, json) => {
  if (path === 'POST /api/Account/login') return [200, { apiKey: 'kavita-key' }]
  if (req.headers['x-api-key'] !== 'kavita-key') return [401]
  if (path === 'GET /api/Library/libraries') return [200, libraries]
  if (path === 'GET /api/Users?includePending=true') return [200, members.map(({ password: _, invite: __, ...m }) => m)]
  if (path === 'POST /api/Account/invite') {
    const member = { id: ++nextId, username: json.email, email: json.email, isPending: true, invite: json }
    members.push(member)
    return [200, { emailLink: `http://kavita/${link(member)}`, emailSent: false, invalidEmail: true }]
  }
  if (path === 'POST /api/Account/confirm-email') {
    const member = members.find((m) => m.email === json.email && m.isPending)
    if (!member || json.token !== TOKEN || json.username !== member.username) return [400, 'invalid-email-confirmation']
    Object.assign(member, { isPending: false, password: json.password })
    return [200, { id: member.id }]
  }
  if (path === 'POST /api/Account/reset-password') {
    const member = members.find((m) => m.username === json.userName)
    if (member) member.password = json.password
    return [200]
  }
  const gone = members.findIndex((m) => path === `DELETE /api/Users/delete-user?userId=${m.id}`)
  if (gone >= 0) return members.splice(gone, 1) && [200]
  const pending = members.find((m) => path === `GET /api/Account/invite-url?userId=${m.id}&withBaseUrl=false`)
  return pending ? [200, link(pending)] : [404]
})

beforeEach(() => {
  db().exec('DELETE FROM accounts; DELETE FROM audit_log')
  abs = [{ id: 'abs-root', username: 'Boss', password: 'old' }]
  members = [{ id: 1, username: 'Boss', email: '', isPending: false, password: 'old' }]
  libraries = [{ id: 4 }, { id: 9 }]
  writes = []
  failing = ''
  answerWith = undefined
  nextId = 1
})
after(() => {
  db().close()
  rmSync(dir, { recursive: true })
})

const add = async (username: string) => {
  assert.equal(await createRequester('Boss', username, 'first password'), undefined)
  return listAccounts().find((a) => a.username === username)!
}
const says = (id: number) => sharedAccounts(id).map((s) => s.says)

test('a new Requester gets both accounts, and a reset changes both passwords', async () => {
  const sam = await add('sam')
  assert.match(says(sam.id)[0], /^not made: Not tried yet/)
  assert.equal(await shareAccount('Boss', sam, 'first password'), 'Audiobookshelf: made. Kavita: made.')
  assert.deepEqual(says(sam.id), ['made by Arrmy', 'made by Arrmy'])
  const { type, isActive, permissions, password } = abs[1] as any
  assert.deepEqual([type, isActive, password], ['user', true, 'first password'])
  assert.deepEqual(permissions, { download: true, update: false, delete: false, upload: false, accessAllLibraries: true, accessAllTags: true })
  assert.deepEqual([members[1].isPending, members[1].password, members[1].invite!.libraries], [false, 'first password', [4, 9]])
  assert.ok(!(members[1].invite!.roles as string[]).includes('Admin'))

  assert.equal(await shareAccount('Boss', sam, 'second password'), 'Audiobookshelf: password changed. Kavita: password changed.')
  assert.deepEqual([abs[1].password, members[1].password, abs[0].password, members[0].password], ['second password', 'second password', 'old', 'old'])

  writes = []
  deleteRequester('Boss', sam.id)
  assert.deepEqual([writes, abs.length, members.length], [[], 2, 2])
  // whoever gets the name next does not get the old person's accounts
  await shareAccount('Boss', await add('sam'), 'third password!')
  assert.deepEqual(writes, [])
})

test('a username that already exists, in any case, is never written to', async () => {
  abs.push({ id: 'abs-mum', username: 'Mum', password: 'hers' })
  members.push({ id: 7, username: 'someone', email: 'MUM', isPending: true })
  const mum = await add('mum')
  for (const password of ['first password', 'second password']) {
    assert.equal(await shareAccount('Boss', mum, password), 'Audiobookshelf: already existed, left alone. Kavita: already existed, left alone.')
  }
  assert.deepEqual(writes, [])
  assert.match(says(mum.id).join(), /^already existed.*,already existed/)
})

test('an app that fails is recorded without the password, and a reset finishes the job', async () => {
  const sam = await add('sam')
  failing = 'confirm-email'
  assert.equal(await shareAccount('Boss', sam, 'first password'), 'Audiobookshelf: made. Kavita: not made: kavita POST /api/Account/confirm-email: 500.')
  assert.equal(members[1].isPending, true)
  failing = '/api/users/' // Audiobookshelf's password change
  assert.match(await shareAccount('Boss', sam, 'second password'), /^Audiobookshelf: password not changed: .*Kavita: made\.$/)
  assert.match(says(sam.id)[0], /^made by Arrmy, but its password was not changed/)
  assert.deepEqual([members.length, members[1].password], [2, 'second password'])
  const kept = JSON.stringify([auditLog(), db().prepare('SELECT * FROM shared_accounts').all()])
  assert.ok(kept.includes('confirm-email: 500') && !kept.includes('first password') && !kept.includes('second password'))

  failing = ''
  const bob = await add('bob')
  libraries = []
  delete process.env.ABS_API_KEY
  assert.equal(await shareAccount('Boss', bob, 'first password'), 'Audiobookshelf: not made: ABS_API_KEY is not set. Kavita: not made: Kavita has no library yet.')
  process.env.ABS_API_KEY = 'abs-key'
})

test('a reinstalled Kavita: the same id under another name is not ours', async () => {
  const sam = await add('sam')
  await shareAccount('Boss', sam, 'first password')
  const id = members[1].id
  members = [members[0], { id, username: 'mum', email: 'mum', isPending: false, password: 'hers' }]
  assert.match(await shareAccount('Boss', sam, 'second password'), /Kavita: made\.$/)
  assert.deepEqual(members.map((m) => [m.username, m.password]), [['Boss', 'old'], ['mum', 'hers'], ['sam', 'second password']])
})

test('of an answer to a call with a password, only the status and Kavita\'s descriptions go on', async () => {
  const sam = await add('sam')
  const password = `token=${'long "password" '.repeat(12)}`, padding = 'x'.repeat(400)
  const kept = () => JSON.stringify([says(sam.id), auditLog(), db().prepare('SELECT * FROM shared_accounts').all()])
  failing = 'POST /api/'
  const said = [await shareAccount('Boss', sam, password)]
  for (const [path, answer] of [
    ['confirm-email', [{ description: 'Too short.' }, { value: password }, password, TOKEN]],
    ['confirm-email', { message: `${padding}${password}${TOKEN}` }],
    ['', undefined],
    ['reset-password', `${padding}${password}`],
    ['/api/users/', { error: `${padding}${password}` }],
  ] as const) {
    failing = path
    answerWith = answer
    said.push(await shareAccount('Boss', sam, password))
    assert.doesNotMatch(said.at(-1)! + kept(), /long|xxx|a\+b/)
  }
  assert.match(said[1], /confirm-email: 500 Too short\.\.$/)
  assert.match(said[2], /confirm-email: 500\.$/)
  assert.match(said[4], /reset-password: 500\.$/)
  assert.match(said[5], /PATCH \/api\/users\/abs-\d+: 500\. Kavita/)
  assert.doesNotMatch(said[0], /long/)
})

test('two runs at once for one account: one creates, the other changes the password', async () => {
  const sam = await add('sam')
  assert.deepEqual(await Promise.all(['first password', 'second password'].map((p) => shareAccount('Boss', sam, p))),
    ['Audiobookshelf: made. Kavita: made.', 'Audiobookshelf: password changed. Kavita: password changed.'])
  assert.deepEqual(says(sam.id), ['made by Arrmy', 'made by Arrmy'])
  assert.deepEqual([abs.length, members.length, abs[1].password, members[1].password], [2, 2, 'second password', 'second password'])
})

test('deleting removes the users Arrmy made, and only those', async () => {
  abs.push({ id: 'abs-mum', username: 'Mum', password: 'hers' })
  const mum = await add('mum'), sam = await add('sam')
  await shareAccount('Boss', mum, 'first password')
  await shareAccount('Boss', sam, 'first password')
  assert.equal(await unshareAccount('Boss', mum), 'Audiobookshelf: already existed, left alone. Kavita: removed.')
  assert.equal(await unshareAccount('Boss', await add('new')), 'Audiobookshelf: none made. Kavita: none made.')

  // a reinstalled Kavita gave sam's id to someone else
  Object.assign(members.find((m) => m.username === 'sam')!, { username: 'other', email: 'other' })
  failing = 'DELETE /api/users'
  assert.equal(await unshareAccount('Boss', sam), `Audiobookshelf: not removed: audiobookshelf DELETE /api/users/${abs[2].id}: 500 broken: . Kavita: already gone.`)
  failing = ''
  assert.equal(await unshareAccount('Boss', sam), 'Audiobookshelf: removed. Kavita: already gone.')
  assert.deepEqual([abs.map((u) => u.username), members.map((m) => m.username)], [['Boss', 'Mum'], ['Boss', 'other']])
  assert.equal(auditLog()[0].action, 'Shared accounts removed')
})
