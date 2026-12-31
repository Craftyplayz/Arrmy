import assert from 'node:assert/strict'
import { test } from 'node:test'
import { type FadedBook, pickFadedPage } from '../src/lib/books/fadedpage.ts'

const found: FadedBook[] = [
  { pid: '20210270', title: 'The Magic Faraway Tree (Faraway Tree #2)', author: 'Enid Blyton' },
  { pid: '20190424', title: 'Five on a Treasure Island (Famous Five #1)', author: 'Enid Blyton' },
  { pid: '1', title: 'The Enchanted Wood', author: 'Someone Else' },
  { pid: '20190802', title: 'The Famous Five Have a Puzzling Time and Other Stories [AKA Famous Five Story Collection] (Famous Five #22)', author: 'Enid Blyton' },
]

test('FadedPage: the book by title and author, its series number and AKA left out', () => {
  assert.equal(pickFadedPage(found, { title: 'The magic Faraway Tree', author: 'Enid Blyton' })?.pid, '20210270')
  assert.equal(pickFadedPage(found, { title: 'Five on a Treasure Island', author: 'Enid Blyton' })?.pid, '20190424')
  assert.equal(pickFadedPage(found, { title: 'The Famous Five Have a Puzzling Time and Other Stories', author: 'Enid Blyton' })?.pid, '20190802')
})

test('FadedPage: another author, another book or no author is no match', () => {
  assert.equal(pickFadedPage(found, { title: 'The Enchanted Wood', author: 'Enid Blyton' }), undefined)
  assert.equal(pickFadedPage(found, { title: 'Up the Faraway Tree', author: 'Enid Blyton' }), undefined)
  assert.equal(pickFadedPage(found, { title: 'The Magic Faraway Tree', author: null }), undefined)
})
