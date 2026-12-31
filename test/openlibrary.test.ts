import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { bookGroup } from '../src/lib/books/catalog.ts'

test('a series by an author with initials is found, however OpenLibrary writes them', async () => {
  process.env.HARDCOVER_TOKEN = 't'
  for (const [id, written, indexed] of [[1, 'J.R.R. Tolkien', 'j.r.r. tolkien'], [2, 'J. R. R. Tolkien', 'j r r tolkien']] as const) {
    mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        return Response.json({ data: { series: [{ name: 'Rings', author: { name: 'J.R.R. Tolkien' }, book_series: [{ position: 1, book: { title: 'The Two Towers' } }] }] } })
      }
      // like the real search: a phrase matches only the initials as the record writes them
      const found = new URL(url).searchParams.get('q')!.includes(`"${indexed}"`)
      return Response.json({ docs: found ? [{ key: '/works/OL27479W', title: 'The Two Towers', author_name: [written] }] : [] })
    })
    assert.deepEqual((await bookGroup('series', id))!.unmatched, [], written)
    mock.restoreAll()
  }
})
