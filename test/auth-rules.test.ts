import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hashPassword, verifyPassword } from '../src/lib/auth/password.ts'
import {
  ATTEMPT_WINDOW, bucketsFor, clientOf, isLocked, isPublicPath, isSameOrigin, MAX_ATTEMPTS, network, passwordProblem,
  renewedExpiry, SESSION_LIFETIME, sign, unsign, usernameProblem,
} from '../src/lib/auth/rules.ts'

test('a password verifies against its own hash only', async () => {
  const hash = await hashPassword('correct horse é')
  assert.match(hash, /^argon2id\$65536\$3\$4\$/)
  assert.notEqual(hash, await hashPassword('correct horse é'))
  assert.equal(await verifyPassword('correct horse é', hash), true)
  assert.equal(await verifyPassword('correct horse é', hash), true)
  assert.equal(await verifyPassword('correct horse', hash), false)
  assert.equal(await verifyPassword('', undefined), false)
  assert.equal(await verifyPassword('', ''), false)
})

test('usernames and passwords are validated', () => {
  for (const good of ['Jo', 'anna.b-c_9', 'a'.repeat(32)]) assert.equal(usernameProblem(good), undefined)
  for (const bad of ['', 'a', 'a'.repeat(33), 'a b', 'a\n', 'é1', '<b>', 'a:b', 'Arrmy', 'doctarr']) assert.ok(usernameProblem(bad), bad)
  assert.ok(passwordProblem('123456789'))
  assert.equal(passwordProblem('1234567890'), undefined)
  assert.ok(passwordProblem('a'.repeat(201)))
})

test('ten failures lock a bucket until the oldest leaves the window', () => {
  const now = 1e12
  const at = Array.from({ length: MAX_ATTEMPTS }, (_, i) => now - i * 1000)
  assert.equal(isLocked(at.slice(1), now), false)
  assert.equal(isLocked(at, now), true)
  assert.equal(isLocked(at, now - (MAX_ATTEMPTS - 1) * 1000 + ATTEMPT_WINDOW), false)
})

test('tunnel, LAN and known browsers have separate buckets', () => {
  const tunnel = clientOf(new Headers({ 'cf-connecting-ip': '203.0.113.9', 'x-forwarded-for': '1.1.1.1, 203.0.113.9' }))
  const lan = clientOf(new Headers({ 'x-forwarded-for': '::ffff:192.168.16.20' }))
  assert.deepEqual(tunnel, { ip: '203.0.113.9', tunnel: true })
  assert.deepEqual(lan, { ip: '192.168.16.20', tunnel: false })
  assert.deepEqual(clientOf(new Headers({ 'cf-connecting-ip': 'junk' })), { ip: 'unknown', tunnel: true })
  assert.equal(bucketsFor('sam', tunnel, undefined).some((b) => bucketsFor('sam', lan, undefined).includes(b)), false)
  assert.deepEqual(bucketsFor('sam', tunnel, 'x'), ['device:x'])
})

test('an IPv6 address counts as its /64', () => {
  assert.equal(network('203.0.113.9'), '203.0.113.9')
  assert.equal(network('2001:db8::1'), '2001:db8:0:0::/64')
  assert.equal(network('2001:0db8:0:0:ffff::2'), network('2001:db8::1'))
  assert.notEqual(network('2001:db8:0:1::1'), network('2001:db8::1'))
  assert.equal(network('::1'), '0:0:0:0::/64')
  assert.equal(network('fe80::1%eth0'), 'fe80:0:0:0::/64')
  assert.equal(network('unknown'), 'unknown')
})

test('a cookie must be signed with our secret for this purpose', () => {
  const cookie = sign('session', 'abc', 'secret')
  assert.equal(unsign('session', cookie, 'secret'), 'abc')
  assert.equal(unsign('session', cookie, 'other'), undefined)
  assert.equal(unsign('device:sam', cookie, 'secret'), undefined)
  for (const bad of [undefined, '', 'abc', 'abc.', '.x', `x${cookie}`, `${cookie}x`, `${cookie}.x`, `abc.${'é'.repeat(43)}`])
    assert.equal(unsign('session', bad, 'secret'), undefined)
})

test('a session renews once a day', () => {
  const start = 1e12, day = 24 * 60 * 60_000, expiry = start + SESSION_LIFETIME
  assert.equal(renewedExpiry(expiry, start + day - 1), undefined)
  assert.equal(renewedExpiry(expiry, start + day), start + day + SESSION_LIFETIME)
})

test('only the listed paths are public', () => {
  for (const path of ['/sign-in', '/api/health', '/api/hooks/radarr', '/api/discord', '/api/device/files', '/api/img', '/_next/static/a.js', '/favicon.ico'])
    assert.equal(isPublicPath(path), true, path)
  for (const path of ['/', '/admin', '/admin/x.png', '/sign-inn', '/api/healthy', '/api/discordx', '/api/requests', '/x/api/health'])
    assert.equal(isPublicPath(path), false, path)
})

test('state-changing requests need our own Origin', () => {
  const from = (origin?: string) => new Headers({ host: 'arrmy.example.com', ...(origin && { origin }) })
  assert.equal(isSameOrigin('GET', from()), true)
  assert.equal(isSameOrigin('POST', from('https://arrmy.example.com')), true)
  for (const origin of [undefined, 'null', 'https://radarr.example.com', 'https://arrmy.example.com.evil.net'])
    assert.equal(isSameOrigin('POST', from(origin)), false)
})
