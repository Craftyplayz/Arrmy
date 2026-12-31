import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, test } from 'node:test'
import { db } from '../src/lib/db.ts'
import { kavita } from '../src/lib/wiring/kavita.ts'

Object.assign(process.env, { ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'password', ARRMY_DB: ':memory:' })

test('Kavita: the first run registers the Admin, makes the libraries, shared with the accounts Arrmy made, and scans them; later runs write nothing', async () => {
  let admin = false, refuse = true
  const libraries: Record<string, unknown>[] = []
  const posts: string[] = []
  const granted: [string, string[]][] = []
  db().exec("INSERT INTO accounts (id, username, password_hash, role) VALUES (2, 'sam', 'x', 'requester'); INSERT INTO shared_accounts VALUES (2, 'kavita', 'made', '2', NULL)")
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (d) => (body += d)).on('end', () => {
      if (req.method === 'POST') posts.push(req.url!)
      const answer = (status: number, json?: unknown) => res.writeHead(status).end(JSON.stringify(json))
      if (req.url === '/api/Admin/exists') return answer(200, admin)
      if (req.url === '/api/Account/register' || req.url === '/api/Account/login') {
        assert.deepEqual(JSON.parse(body), { username: 'admin', password: 'password' })
        if (refuse) return answer(400, [{ code: 'PasswordTooShort', description: 'Passwords must be at least 6 characters.' }])
        admin = true
        return answer(200, { apiKey: 'key' })
      }
      if (req.headers['x-api-key'] !== 'key') return answer(401)
      if (req.url === '/api/Library/libraries') return answer(200, libraries)
      if (req.url === '/api/Library/create') libraries.push({ ...JSON.parse(body), id: 7 + libraries.length })
      if (req.url === '/api/Users') return answer(200, [{ id: 2, username: 'sam', libraries: [{ id: 7 }] }, { id: 3, username: 'mum', libraries: [] }])
      if (req.url === '/api/Library/grant-access') {
        const { username, selectedLibraries } = JSON.parse(body)
        granted.push([username, selectedLibraries.map((l: { name: string }) => l.name)])
      }
      answer(200)
    })
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  after(() => server.close())
  process.env.KAVITA_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  await assert.rejects(kavita(), /at least 6 characters/)
  refuse = false
  posts.length = 0
  await kavita()
  assert.deepEqual(posts, ['/api/Account/register', ...[7, 8, 9].flatMap((id) => ['/api/Library/create', `/api/Library/scan?libraryId=${id}&force=false`, '/api/Library/grant-access'])])
  assert.deepEqual(libraries.map((l) => [l.name, l.type, l.folders]), [['Books', 2, ['/data/media/books']], ['Manga', 0, ['/data/media/comics/manga']], ['Comics', 1, ['/data/media/comics/comics']]])
  assert.deepEqual(granted.map(([who]) => who), ['sam', 'sam', 'sam'])
  assert.deepEqual(granted[0], ['sam', ['Books']])
  assert.deepEqual(granted[1], ['sam', ['Books', 'Manga']])
  posts.length = 0
  await kavita()
  assert.deepEqual(posts, [])
})
