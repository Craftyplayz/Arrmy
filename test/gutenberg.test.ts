import assert from 'node:assert/strict'
import { test } from 'node:test'
import { catalogBooks, csvRows, pickGutenberg } from '../src/lib/books/gutenberg.ts'

const CSV = `Text#,Type,Issued,Title,Language,Authors,Subjects
1342,Text,1998-06-01,Pride and Prejudice,en,"Austen, Jane, 1775-1817","England -- Fiction; ""Courtship"" -- Fiction"
84,Text,1993-10-01,"Frankenstein; Or, The Modern Prometheus",en,"Shelley, Mary Wollstonecraft, 1797-1851",Science fiction
9,Sound,2001-01-01,Emma,en,"Austen, Jane, 1775-1817",
17,Text,2000-01-01,"Le Comte de
Monte-Cristo",fr,"Dumas, Alexandre, 1802-1870",
30,Text,2000-01-01,Beowulf,en,Anonymous,
`

test('Gutenberg: the catalog CSV, with quotes, commas and line breaks in fields', () => {
  assert.deepEqual(csvRows('a,"b,""c"""\r\n"d\ne",f'), [['a', 'b,"c"'], ['d\ne', 'f']])
  assert.deepEqual(catalogBooks(CSV), [
    { id: '1342', title: 'Pride and Prejudice', author: 'Jane Austen' },
    { id: '84', title: 'Frankenstein; Or, The Modern Prometheus', author: 'Mary Wollstonecraft Shelley' },
    { id: '30', title: 'Beowulf', author: 'Anonymous' },
  ])
})

test('Gutenberg: the book by title and author; another author or none is no match', () => {
  const books = catalogBooks(CSV)
  assert.equal(pickGutenberg(books, { title: 'Pride and Prejudice', author: 'Jane Austen' })?.id, '1342')
  assert.equal(pickGutenberg(books, { title: 'Pride and Prejudice', author: 'Seth Grahame-Smith' }), undefined)
  assert.equal(pickGutenberg(books, { title: 'Pride and Prejudice', author: null }), undefined)
})
