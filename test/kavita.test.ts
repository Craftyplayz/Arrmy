import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, test } from 'node:test'
import { kavita } from '../src/lib/wiring/kavita.ts'

Object.assign(process.env, { ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'password' })

test('Kavita: the first run registers the Admin, makes one library and scans it; later runs write nothing', async () => {
  let admin = false, refuse = true
  const libraries: Record<string, unknown>[] = []
  const posts: string[] = []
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
      if (req.url === '/api/Library/create') libraries.push({ ...JSON.parse(body), id: 7 })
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
  assert.deepEqual(posts, ['/api/Account/register', '/api/Library/create', '/api/Library/scan?libraryId=7&force=false'])
  assert.deepEqual([libraries[0]!.type, libraries[0]!.folders], [2, ['/data/media/books']])
  posts.length = 0
  await kavita()
  assert.deepEqual(posts, [])
})
