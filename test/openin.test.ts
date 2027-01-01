import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, test } from 'node:test'
import { db } from '../src/lib/db.ts'
import { fillShownAs } from '../src/lib/requests/openin.ts'
import { openIn } from '../src/lib/requests/openinrules.ts'

Object.assign(process.env, { ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'password', ARRMY_DB: ':memory:', ABS_API_KEY: 'k' })

test('Open in: each app its own address, and no button without an id or a published address', () => {
  assert.deepEqual(openIn('tv', '42', 'abc', 'example.com'), { app: 'Plex', url: 'https://app.plex.tv/desktop/#!/server/abc/details?key=%2Flibrary%2Fmetadata%2F42' })
  assert.equal(openIn('audiobook', 'li_1-a', null, 'example.com')?.url, 'https://books.example.com/audiobookshelf/item/li_1-a')
  assert.equal(openIn('ebook', '2/17', null, 'example.com')?.url, 'https://kavita.example.com/library/2/series/17')
  for (const none of [openIn('movie', null, 'abc'), openIn('movie', '42', null), openIn('movie', 'undefined', 'abc'), openIn('ebook', '2/17', null, ''), openIn('podcast', '1', 'abc', 'example.com')]) {
    assert.equal(none, null)
  }
})

test('Open in: the ids of Available books are kept, and a book that is not found is not asked for again at once', async () => {
  const asked: string[] = []
  const server = createServer((req, res) => {
    const path = req.url!.split('?')[0]!
    asked.push(path)
    const answers: Record<string, unknown> = {
      '/api/libraries': { libraries: [{ id: 'lib', mediaType: 'book', folders: [{ fullPath: '/audiobooks' }] }] },
      '/api/libraries/lib/items': { results: [{ id: 'item-1', relPath: 'Jane Austen/Emma', media: { metadata: { title: 'Emma', authorName: 'Jane Austen' } } }] },
      '/api/Account/login': { apiKey: 'key' },
      '/api/Search/search': { chapters: [{ id: 5, titleName: 'Emma', writers: [{ name: 'Jane Austen' }] }] },
      '/api/Search/series-for-chapter': { id: 17, libraryId: 2 },
    }
    res.end(JSON.stringify(answers[path]))
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  after(() => server.close())
  process.env.ABS_URL = process.env.KAVITA_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  for (const [id, type, title] of [[1, 'audiobook', 'Emma'], [2, 'ebook', 'Emma'], [3, 'audiobook', 'Persuasion']] as const) {
    db().prepare(`INSERT INTO requests (id, media_type, external_id, title, requested_by, requested_at, asked_at) VALUES (?, ?, ?, ?, 'mum', 0, 0)`).run(id, type, id, title)
    db().prepare(`INSERT INTO request_books (id, request_id, work_id, title, author, available_at) VALUES (?, ?, ?, ?, 'Jane Austen', 1)`).run(id, id, id, title)
  }
  await fillShownAs()
  assert.deepEqual(db().prepare('SELECT shown_as FROM request_books ORDER BY id').all().map((b) => b.shown_as), ['item-1', '2/17', null])
  asked.length = 0
  await fillShownAs()
  assert.deepEqual(asked, [])
})
