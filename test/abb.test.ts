import assert from 'node:assert/strict'
import { createServer, request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, test } from 'node:test'
import { abbToken } from '../scripts/lazylibrarian.mjs'
import { startAbbRelay, upstreamPath } from '../src/lib/abb/relay.ts'

process.env.SESSION_SECRET = 's'
const token = abbToken('s')

test('relay: only page paths, only with the token', () => {
  assert.equal(upstreamPath(`/abb/${token}/?s=a+b&cat=undefined%2Cundefined`, token), '/?s=a+b&cat=undefined%2Cundefined')
  assert.equal(upstreamPath(`/abb/${token}/page/2/?s=a`, token), '/page/2/?s=a')
  assert.equal(upstreamPath(`/abb/${token}//abss/some-book/`, token), '/abss/some-book/')
  for (const bad of ['/abb/wrong/x', '/abb', `http://evil.example/abb/${token}/`, `/other/${token}/`]) assert.equal(upstreamPath(bad, token), 403, bad)
  for (const bad of ['../x', 'a/../../x', '%2e%2e/x', 'http://evil.example/', '\\\\evil.example', 'a@b']) assert.equal(upstreamPath(`/abb/${token}/${bad}`, token), 400, bad)
})

test('relay: passes a page through the proxy as a browser, and nothing else', async () => {
  const seen: string[] = []
  const site = createServer((req, res) => {
    seen.push(`${req.headers.host} ${req.url} ${req.headers['user-agent']!.slice(0, 7)}`)
    if (req.url === '/away/') return void res.writeHead(302, { Location: 'https://evil.example/' }).end()
    if (req.url === '/moved') return void res.writeHead(301, { Location: '/abss/book/' }).end()
    if (req.url === '/huge/') return void res.end(Buffer.alloc(6 * 1024 * 1024))
    res.writeHead(200, { 'Content-Type': 'text/html' }).end('<p>page</p>')
  })
  const proxy = createServer().on('connect', (req, socket) => {
    seen.push(`CONNECT ${req.url}`)
    socket.write('HTTP/1.1 200 OK\r\n\r\n')
    site.emit('connection', socket)
  })
  await new Promise<void>((ok) => proxy.listen(0, '127.0.0.1', ok))
  const relay = startAbbRelay(0, () => ({ host: 'abb.example', proxy: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`, secure: (s) => s }))
  await new Promise((ok) => relay.once('listening', ok))
  after(() => { relay.close(); proxy.close(); proxy.closeAllConnections() })
  const ask = (path: string, method = 'GET', headers: Record<string, string> = {}) =>
    new Promise<[number, string]>((ok, fail) => {
      request({ port: (relay.address() as AddressInfo).port, path, method, headers }, (res) => {
        let body = ''
        res.on('data', (d) => (body += d)).on('end', () => ok([res.statusCode!, body]))
      }).on('error', fail).end()
    })

  // LazyLibrarian asks to switch to HTTP/2 on book pages; it must still be answered
  assert.deepEqual(await ask(`/abb/${token}//abss/book/`, 'GET', { Connection: 'Upgrade, HTTP2-Settings', Upgrade: 'h2c' }), [200, '<p>page</p>'])
  assert.deepEqual(seen, ['CONNECT abb.example:443', 'abb.example /abss/book/ Mozilla'])
  assert.deepEqual(await ask(`/abb/${token}/moved`), [200, '<p>page</p>'])
  seen.splice(0)
  assert.equal((await ask(`/abb/${token}/`, 'POST'))[0], 405)
  assert.equal((await ask('/abb/wrong/'))[0], 403)
  assert.equal((await ask(`/abb/${token}/../x`))[0], 400)
  assert.equal(seen.length, 0)
  const log = console.error
  console.error = () => {}
  assert.equal((await ask(`/abb/${token}/away/`))[0], 502)
  assert.equal((await ask(`/abb/${token}/huge/`))[0], 502)
  console.error = log
  assert.ok(seen.every((line) => !line.includes('evil')))
})
