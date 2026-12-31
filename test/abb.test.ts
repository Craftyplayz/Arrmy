import assert from 'node:assert/strict'
import { createServer, request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, test } from 'node:test'
import { abbToken, libgenToken } from '../scripts/lazylibrarian.mjs'
import { libgenLinks, type Site, startAbbRelay, upstreamPath } from '../src/lib/abb/relay.ts'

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
    if (req.url === '/get.php?md5=a') return void res.writeHead(307, { Location: 'https://cdn3.booksdl.lc/get.php?md5=a&key=K' }).end()
    if (req.url === '/get.php?md5=b') return void res.writeHead(307, { Location: 'https://cdn3.evil.example/get.php?md5=b' }).end()
    if (req.url === '/index.php?req=x') return void res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<a href="/ads.php?md5=a">1</a><a href="https://libgen.li/x">2</a>')
    if (req.headers.host === 'cdn3.booksdl.lc') return void res.writeHead(200, { 'Content-Type': 'application/epub+zip', 'Content-Disposition': 'attachment; filename="b.epub"' }).end(Buffer.alloc(6 * 1024 * 1024, 'P'))
    res.writeHead(200, { 'Content-Type': 'text/html' }).end('<p>page</p>')
  })
  const proxy = createServer().on('connect', (req, socket) => {
    seen.push(`CONNECT ${req.url}`)
    socket.write('HTTP/1.1 200 OK\r\n\r\n')
    site.emit('connection', socket)
  })
  await new Promise<void>((ok) => proxy.listen(0, '127.0.0.1', ok))
  const via = { proxy: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`, secure: (s: any) => s }
  const sites = (): Record<string, Site> => ({
    abb: { name: 'AudioBook Bay', token: abbToken, upstream: { host: 'abb.example', ...via } },
    libgen: { name: 'LibGen', token: libgenToken, rewrite: libgenLinks, atOnce: 1, upstream: { host: 'libgen.example', alsoTo: /^[a-z0-9-]+\.booksdl\.[a-z]+$/, maxBytes: 10 * 1024 * 1024, ...via } },
  })
  const relay = startAbbRelay(0, sites)
  await new Promise((ok) => relay.once('listening', ok))
  after(() => { relay.close(); proxy.close(); proxy.closeAllConnections() })
  let disposition: string | undefined
  const ask = (path: string, method = 'GET', headers: Record<string, string> = {}) =>
    new Promise<[number, string]>((ok, fail) => {
      request({ port: (relay.address() as AddressInfo).port, path, method, headers }, (res) => {
        let body = ''
        disposition = res.headers['content-disposition']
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
  // LibGen: its file servers send more than a page, under the name of the file
  const lg = libgenToken('s')
  const [status, body] = await ask(`/libgen/${lg}/get.php?md5=a`)
  assert.deepEqual([status, body.length, disposition], [200, 6 * 1024 * 1024, 'attachment; filename="b.epub"'])
  assert.ok(seen.includes('CONNECT libgen.example:443') && seen.includes('CONNECT cdn3.booksdl.lc:443'))
  assert.equal((await ask(`/libgen/${token}/get.php?md5=a`))[0], 403, 'the token of another site')
  assert.deepEqual(await ask(`/libgen/${lg}/index.php?req=x`), [200, `<a href="http://arrmy:3001/libgen/${lg}/ads.php?md5=a">1</a><a href="#">2</a>`])
  assert.equal((await ask(`/constructor/${token}/`))[0], 403)
  assert.equal((await ask(`/other/${token}/`))[0], 403)
  console.error = () => {}
  assert.equal((await ask(`/libgen/${lg}/get.php?md5=b`))[0], 502, 'a server that is not LibGen')
  console.error = log
  assert.ok(seen.every((line) => !line.includes('evil')))
})

test('relay: LibGen pages keep only download links, and those go to the relay', () => {
  const base = 'http://arrmy:3001/libgen/T'
  const html = `<a href="/ads.php?md5=AB">a</a> <a href='ads.php?md5=CD'>b</a> <a href="get.php?md5=EF&amp;key=K">c</a>
    <a href="https://libgen.li/ads.php?md5=AB">d</a> <a href="http://library.lol/main/AB">e</a> <a href="//evil.example/">f</a>
    <a href="/edition.php?id=1">g</a> <a href="magnet:?xt=urn:btih:AB">h</a> <a HREF = "javascript:x">i</a>
    <a href=/ads.php?md5=GH>j</a> <a href=https://libgen.li/x>k</a>`
  assert.equal(libgenLinks(html, base), `<a href="${base}/ads.php?md5=AB">a</a> <a href='${base}/ads.php?md5=CD'>b</a> <a href="${base}/get.php?md5=EF&amp;key=K">c</a>
    <a href="#">d</a> <a href="#">e</a> <a href="#">f</a>
    <a href="#">g</a> <a href="#">h</a> <a href="#">i</a>
    <a href="${base}/ads.php?md5=GH">j</a> <a href="#">k</a>`)
})

test('relay: LibGen has its own token, and its downloads follow it to its file servers only', async () => {
  const lg = libgenToken('s')
  assert.notEqual(lg, token)
  assert.equal(upstreamPath(`/libgen/${lg}/index.php?req=five+on+a+treasure+island`, lg, 'libgen'), '/index.php?req=five+on+a+treasure+island')
  assert.equal(upstreamPath(`/libgen/${token}/index.php`, lg, 'libgen'), 403)
  assert.equal(upstreamPath(`/abb/${lg}/`, lg, 'libgen'), 403)
})
