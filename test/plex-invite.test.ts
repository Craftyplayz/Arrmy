import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, test } from 'node:test'
import { createRequester, deleteRequester, listAccounts } from '../src/lib/accounts.ts'
import { auditLog } from '../src/lib/audit.ts'
import { db } from '../src/lib/db.ts'
import { emailProblem, invitePlex, plexInviteSays } from '../src/lib/shared-accounts/plex.ts'

const dir = mkdtempSync(join(tmpdir(), 'arrmy-plex-'))
Object.assign(process.env, { ARRMY_DB: join(dir, 'arrmy.db'), ADMIN_USERNAME: 'Boss', ADMIN_PASSWORD: 'boss password', PLEX_TOKEN: 'owner-token' })

let calls: { path: string; token?: string; body: string }[], failing: string
const server = createServer((req, res) => {
  let body = ''
  req.on('data', (d) => (body += d)).on('end', () => {
    const path = `${req.method} ${req.url}`
    calls.push({ path, token: req.headers['x-plex-token'] as string | undefined, body })
    if (failing && path.includes(failing)) return res.writeHead(400).end('<Response code="400" status="Sharing failed"/>')
    if (path === 'GET /identity') return res.writeHead(200).end(JSON.stringify({ MediaContainer: { machineIdentifier: 'machine-1' } }))
    if (path === 'GET /api/servers/machine-1') {
      return res.writeHead(200).end('<MediaContainer><Server machineIdentifier="machine-1"><Section key="1" id="101" title="Movies"/><Section id="102" key="2" title="TV"/></Server></MediaContainer>')
    }
    res.writeHead(201).end('<MediaContainer/>')
  })
})
await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
after(() => server.close())
const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
Object.assign(process.env, { PLEX_URL: url, PLEXTV_URL: url })

const sam = async () => {
  await createRequester('Boss', 'sam', 'sam password!')
  return listAccounts().find((a) => a.username === 'sam')!
}

beforeEach(() => {
  db().exec('DELETE FROM accounts; DELETE FROM audit_log')
  calls = []
  failing = ''
})

test('an invite goes into the Plex Home, then shares every library of this server with that email', async () => {
  const account = await sam()
  assert.equal(await invitePlex('Boss', account, 'sam@example.com'), 'Plex: invite sent to sam@example.com.')
  assert.deepEqual(calls.map((c) => c.path), [
    'GET /identity', 'POST /api/home/users?invitedEmail=sam%40example.com', 'GET /api/servers/machine-1', 'POST /api/servers/machine-1/shared_servers',
  ])
  assert.ok(calls.slice(1).every((c) => c.token === 'owner-token'))
  const share = JSON.parse(calls[3].body)
  assert.deepEqual(share.shared_server, { library_section_ids: [101, 102], invited_email: 'sam@example.com' })
  assert.equal(share.server_id, 'machine-1')
  assert.equal(plexInviteSays(account.id), 'invite sent to sam@example.com; they accept it on plex.tv')
  assert.deepEqual(JSON.parse(auditLog()[0].detail!), { username: 'sam', sent: true })
})

test('a share that fails after the invite says so, is kept for the Admin page, and a retry clears it', async () => {
  const account = await sam()
  failing = 'shared_servers'
  const said = await invitePlex('Boss', account, 'sam@example.com')
  assert.match(said, /^Plex: failed: the Plex Home invite went, but the libraries were not shared: plex\.tv POST .*shared_servers: 400/)
  assert.match(plexInviteSays(account.id), /^invite to sam@example.com failed: the Plex Home invite went/)
  failing = ''
  await invitePlex('Boss', account, 'sam@example.com')
  assert.equal(plexInviteSays(account.id), 'invite sent to sam@example.com; they accept it on plex.tv')
})

test('a retry still shares the libraries when plex.tv refuses the repeated Home invite', async () => {
  const account = await sam()
  failing = 'invitedEmail'
  assert.equal(await invitePlex('Boss', account, 'sam@example.com'), 'Plex: invite sent to sam@example.com.')
  assert.ok(calls.some((c) => c.path === 'POST /api/servers/machine-1/shared_servers'))
})

test('a Home invite and a share that both fail report the Home invite, and the audit log keeps no reason', async () => {
  const account = await sam()
  failing = '/api/'
  assert.match(await invitePlex('Boss', account, 'sam@example.com'), /^Plex: failed: the Plex Home invite failed: plex\.tv POST \/api\/home\/users: 400/)
  assert.deepEqual(JSON.parse(auditLog()[0].detail!), { username: 'sam', failed: true })
})

test('without PLEX_TOKEN nothing is sent', async () => {
  const account = await sam()
  process.env.PLEX_TOKEN = ''
  try {
    assert.equal(await invitePlex('Boss', account, 'sam@example.com'), 'Plex: failed: PLEX_TOKEN is not set.')
    assert.deepEqual(calls, [])
  } finally {
    process.env.PLEX_TOKEN = 'owner-token'
  }
})

test('the invite row goes with the account', async () => {
  const account = await sam()
  await invitePlex('Boss', account, 'sam@example.com')
  deleteRequester('Boss', account.id)
  assert.equal(plexInviteSays(account.id), 'no invite sent')
})

test('only an email address is invited', () => {
  assert.equal(emailProblem('sam@example.com'), undefined)
  for (const bad of ['sam', 'sam@', '@example.com', 'sam@example', 'sam @example.com', `${'a'.repeat(250)}@x.co`]) {
    assert.equal(emailProblem(bad), 'That is not an email address.', bad)
  }
})
