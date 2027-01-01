import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { requestInput } from '../src/app/requests/view.ts'
import { namedIn, sameBook, titlesOf, wellKnown, type Work, worthAsking } from '../src/lib/requests/bookrules.ts'

test('the same book under another spelling, and other books of the same name', () => {
  const same = (have: string, title: string, author: string | null = 'Frank Herbert') => sameBook({ title: have, author }, { title, author: 'Frank Herbert' })
  for (const have of ['Dune', 'DUNE (Unabridged)', 'Dune: A Novel', 'Dune Chronicles 1 - Dune', 'Dune, ']) assert.ok(same(have, 'Dune'), have)
  for (const have of ['Dune Messiah', 'Dune: House Atreides', 'Children of Dune', '']) assert.ok(!same(have, 'Dune'), have)
  assert.ok(!same('Dune', 'Dune Messiah'))
  assert.ok(!same('Dune', 'Dune', 'Someone Else'))
  assert.ok(same('Dune', 'Dune', null))
  assert.ok(sameBook({ title: "Harry Potter and the Philosopher’s Stone", author: 'J.K. Rowling' }, { title: "Harry Potter and the Philosopher's Stone", author: 'J. K. Rowling' }))
  assert.ok(sameBook({ title: 'Mistborn: The Final Empire', author: 'Brandon Sanderson' }, { title: 'Final Empire', author: 'Brandon Sanderson' }))
})

test('a title before another book\'s title is its series, and a release is named after the longest title in it', () => {
  const blyton = (title: string) => ({ title, author: 'Enid Blyton' })
  assert.ok(!sameBook(blyton('The Magic Faraway Tree: 04: Up the Faraway Tree'), blyton('The magic Faraway Tree')))
  assert.ok(sameBook(blyton('The Magic Faraway Tree: 04: Up the Faraway Tree'), blyton('Up the Faraway Tree')))
  assert.ok(sameBook(blyton('The Magic Faraway Tree: Book 2: Enid Blyton'), blyton('The magic Faraway Tree')))
  assert.deepEqual(titlesOf(blyton('The Magic Faraway Tree: 04: Up the Faraway Tree')), ['magic faraway tree 04 up the faraway tree'])
  assert.deepEqual(titlesOf(blyton('Dune: A Novel')), ['dune a novel', 'dune'])

  const seven = ['The Secret Seven', 'Secret Seven Adventure', 'Fun for the Secret Seven'].map(blyton)
  assert.equal(namedIn('Enid Blyton Secret seven #15Fun for the Secret Seven.epub', seven), seven[2])
  assert.equal(namedIn('Enid Blyton - The Secret Seven (Book 1) [epub]', seven), seven[0])
  assert.equal(namedIn('Blyton, Enid - Secret Seven 02 - Secret Seven Adventure', seven), seven[1])
  assert.equal(namedIn('Enid Blyton 15 books', seven), undefined)
})

test("an author's own books, without sets, parts, anthologies, doubles and mistakes", () => {
  const work = (title: string, more: Partial<Work> = {}): Work => ({ workId: 1, title, author: 'A', authorIds: [7], year: 2000, poster: null, editions: 5, ...more })
  const kept = worthAsking([
    work('Emma'), work('EMMA'), work('Emma Box Set'), work('Emma [1/2]'), work('Emma. 2/?'), work('Letters, Part II'), work('The Novels [6 volumes]'), work('Emma, Part Two'), work('Emma / Persuasion'), work('Study Guide: Emma'),
    work('Anthology', { authorIds: [1, 7] }), work('Mistake', { editions: 1 }), work('Brand New', { editions: 1, year: 2026 }), work('Persuasion'),
  ], 7, 2026)
  assert.deepEqual(kept.map((w) => w.title), ['Emma', 'Brand New', 'Persuasion'])
  const all = [work('Emma', { editions: 3000 }), work('Lady Susan', { editions: 15 }), work('Three evening prayers', { editions: 2 })]
  assert.deepEqual(all.map((w) => wellKnown(w, all)), [true, true, false])
})

test('the book form becomes what createRequest takes', () => {
  const form = (entries: [string, string][]) => { const f = new FormData(); for (const [k, v] of entries) f.append(k, v); return requestInput(f) }
  assert.deepEqual(form([['mediaType', 'ebook'], ['id', '5']]), { mediaType: 'ebook', scope: 'title', id: 5 })
  assert.deepEqual(form([['mediaType', 'audiobook'], ['scope', 'author'], ['id', '5'], ['book', '1'], ['book', '2']]), { mediaType: 'audiobook', scope: 'author', id: 5, books: [1, 2] })
  assert.equal(form([['mediaType', 'ebook'], ['scope', 'series'], ['id', '5'], ['book', 'x']]), null)
})

test('the books migration keeps every Request with its downloads, log and Problems', () => {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  const dir = 'src/db/migrations/', files = readdirSync(dir).sort()
  const run = (name: string) => { db.exec('BEGIN IMMEDIATE'); db.exec(readFileSync(dir + name, 'utf8')); db.exec('COMMIT') }
  for (const f of files.filter((n) => n < '008')) run(f)
  db.exec(`INSERT INTO requests (id, media_type, external_id, title, seasons, requested_by, requested_at, asked_at, empty_searches) VALUES
      (3, 'movie', 603, 'Film', NULL, 'mum', 1, 1, 2), (4, 'tv', 55, 'Show', '[1]', 'dad', 2, 2, 0), (9, 'movie', 9, 'Gone', NULL, 'mum', 1, 1, 0);
    DELETE FROM requests WHERE id = 9;
    INSERT INTO downloads (id, request_id, state, title, items, grabbed_at) VALUES (5, 3, 'dead', 'rel', '[7]', 1);
    INSERT INTO download_samples VALUES (5, 1, 2, 3, 4);
    INSERT INTO request_steps (request_id, download_id, kind, label, started_at) VALUES (3, 5, 'grab', 'x', 1);
    INSERT INTO problems (kind, request_id, summary, detail, opened_at) VALUES ('nothing-found', 3, 's', '{}', 1), ('nothing-found', 4, 's', '{}', 1), ('nothing-found', NULL, 's', '{}', 1)`)
  const tables = ['downloads', 'download_samples', 'request_steps', 'problems']
  const all = () => tables.map((t) => db.prepare(`SELECT * FROM ${t}`).all().map((r) => ({ ...r })))
  const before = all(), requests = db.prepare('SELECT * FROM requests').all().map((r) => ({ ...r }))
  run('008-books.sql')
  assert.deepEqual(all(), before)
  assert.deepEqual(db.prepare('SELECT * FROM requests').all().map(({ scope, ...r }) => (assert.equal(scope, 'title'), r)), requests)
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
  const next = db.prepare("INSERT INTO requests (media_type, external_id, title, requested_by, requested_at, asked_at) VALUES ('ebook', 603, 'B', 'm', 1, 1)").run()
  assert.equal(next.lastInsertRowid, 10, 'an id is never used twice')
  assert.throws(() => db.exec("INSERT INTO problems (kind, request_id, summary, detail, opened_at) VALUES ('nothing-found', 3, 's', '{}', 1)"))
  db.exec('DELETE FROM problems; DELETE FROM requests WHERE id = 3')
  assert.equal(db.prepare('SELECT count(*) n FROM downloads').get()!.n, 0, 'children still go with their Request')
})
