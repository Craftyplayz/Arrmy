import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  destination, type EditionRelease, filedAs, type Found, isEditionOf, isPack, isTitle, narratorIn, narratorOfName, narratorsIn, pickFiles, rank, readBy, sameNarrator, toReleases, type Wanted,
} from '../src/lib/requests/editionrules.ts'

const empire: Wanted = { title: 'The Final Empire', author: 'Brandon Sanderson', position: null, series: null }
const dune: Wanted = { title: 'Dune', author: 'Frank Herbert', position: null, series: null }

test('narrators: read from names, grouped whatever the spelling', () => {
  assert.equal(narratorOfName('Dune - Frank Herbert (read by Simon Vance) [M4B]'), 'Simon Vance')
  assert.equal(narratorOfName('Dune.Narrated.by.Scott.Brick.Unabridged.MP3'), 'Scott Brick')
  assert.equal(narratorOfName('Dune {Simon Vance}'), 'Simon Vance')
  assert.equal(narratorOfName('Dune by Frank Herbert'), null)
  assert.equal(narratorIn('Michael Kramer & Kate Reading'), 'Michael Kramer, Kate Reading')
  for (const nobody of ['Various', 'unknown', '64 kbps', '', 'N/A', 'x'.repeat(200)]) assert.equal(narratorIn(nobody), null, nobody)
  assert.deepEqual(narratorsIn([{ narrator: 'R. C. Bray' }, { narrator: 'R.C. Bray' }, { narrator: 'R.C. Bray' }, { narrator: null }, { narrator: 'Wil Wheaton' }]), ['R.C. Bray', 'Wil Wheaton'])
  assert.ok(sameNarrator('Kate Reading, Michael Kramer', 'michael kramer'))
  assert.ok(!sameNarrator('Kate Reading', 'Michael Kramer') && !sameNarrator(null, 'Michael Kramer'))
})

test('a name is this book only when nothing in it says otherwise', () => {
  for (const name of ['Dune', 'Dune - Frank Herbert', 'Frank Herbert - Dune (Unabridged) [M4B 64k]', 'Dune by Frank Herbert', 'Frank.Herbert.Dune.Unabridged.m4b', 'Dune: A Novel', 'Dune, Book 1 - Frank Herbert',
    'Dune (Dune Chronicles, Book 1)', 'Dune - Frank Herbert - read by Simon Vance', 'Herbert, Frank - Dune (1965)', 'Dune 01 - Dune']) assert.ok(isTitle(name, dune), name)
  for (const name of ['Dune Messiah', 'Dune Messiah - Frank Herbert', 'Dune: House Atreides', 'Dune Messiah - Dune, Book 2', 'Dune, Book 2 - Frank Herbert', 'Dune 2', 'Dune - Dune Messiah', 'Dune - Dune Messiah, Book 2',
    'Children of Dune', 'Dune 02 - Dune Messiah', 'Dune Chronicles 1-6', 'Frank Herbert']) assert.ok(!isTitle(name, dune), name)
  for (const name of ['The Final Empire: Mistborn, Book 1 - Brandon Sanderson', 'Mistborn 01 - The Final Empire', '01 - The Final Empire', 'Final Empire (Mistborn Saga)', '1. The Final Empire']) assert.ok(isTitle(name, empire), name)
  assert.ok(!isTitle('Mistborn - Brandon Sanderson', { ...empire, title: 'Mistborn: The Final Empire' }))
  assert.ok(isTitle('Mistborn: The Final Empire', { ...empire, title: 'Mistborn: The Final Empire' }))
  assert.ok(isTitle('1984 - George Orwell', { title: '1984', author: 'George Orwell', position: null, series: null }))
  assert.ok(isPack('Mistborn Trilogy - Brandon Sanderson') && isPack('Dune Books 1-6') && isPack('Dune series') && !isPack('Dune (Dune Series, Book 1)') && !isPack('Dune'))
})

const found = (more: Partial<Found>): Found => ({
  guid: String(more.title), indexer: 'Idx', indexerId: 1, title: 'Dune - Frank Herbert', text: '', size: 1, seeders: 5, peers: 0, narrator: 'Simon Vance', format: 'mp3', bitrate: 64, infoHash: null, link: 'magnet:x', ...more,
})

test('releases: what cannot be used says why, and one torrent of two sources is one', () => {
  const list = toReleases([
    found({ infoHash: 'A', seeders: null }), found({ infoHash: 'A', guid: 'other', narrator: null, seeders: 9 }), found({ title: 'Dune Messiah - Frank Herbert' }), found({ title: 'Dune - Someone Else', guid: '2' }),
    found({ guid: '3', narrator: null }), found({ guid: '4', seeders: 0 }), found({ guid: '5', title: 'Dune (Abridged) - Frank Herbert' }), found({ guid: '6', link: null }),
    found({ guid: '7', title: 'Dune Series Collection - Frank Herbert', text: 'Dune, Dune Messiah', narrator: 'Simon Vance, Scott Brick' }),
  ], dune)
  assert.deepEqual(list.map((r) => r.reasons[0] ?? 'good'), ['good', 'It is not this book', 'It is not this book', 'It does not name one narrator', 'It has no seeders', 'It is not this book', 'It has no torrent', 'It is not this book'])
  assert.equal(list[0]!.seeders, 9)
})

test('releases: a tag list is not a narrator, real narrators stay', () => {
  const sea: Wanted = { title: 'The Old Man and the Sea', author: 'Ernest Hemingway', position: null, series: null }
  const read = (narrator: string, book = sea) => toReleases([found({ title: `${book.title} - ${book.author}`, narrator })], book)[0]!.narrator
  assert.equal(read(narratorIn('Ernest Hemingway, The Old Man, the Sea, Donald Sutherland')!), 'Donald Sutherland')
  assert.equal(read(narratorIn('The Old Man and the Sea')!), null)
  for (const real of ['Donald Sutherland', 'Frank Muller', 'Stephen Fry', 'Ray Porter', 'Full Cast Audio', 'Michael Kramer, Kate Reading', 'Ernest Hemingway', 'Ernest Hemingway, Donald Sutherland']) assert.equal(read(real), real, real)
  assert.equal(read('Emma Thompson', { ...sea, title: 'Emma', author: 'Jane Austen' }), 'Emma Thompson')
  assert.equal(read('Stephen Fry', { ...sea, title: 'Stephen Fry in America', author: 'Stephen Fry' }), 'Stephen Fry')
  // one torrent of two sources: the tags do not hide the narrator
  assert.equal(toReleases([found({ infoHash: 'A', narrator: 'The Old Man, the Sea' }), found({ infoHash: 'A', narrator: 'Frank Muller' })], sea)[0]!.narrator, 'Frank Muller')
})

test('the best: m4b, then mp3 by bitrate, one book before a pack, then seeders; only of this narrator', () => {
  const r = (guid: string, more: Partial<EditionRelease>) => ({ guid, acceptable: true, reasons: [], narrator: 'Simon Vance', pack: false, seeders: 1, bitrate: 64, format: 'mp3', ...more }) as EditionRelease
  const list = [r('low', {}), r('high', { bitrate: 128 }), r('pack', { format: 'm4b', pack: true, seeders: 99 }), r('one', { format: 'm4b' }), r('more', { format: 'm4b', seeders: 8 }), r('flac', { format: 'flac', bitrate: 900 }), r('other', { format: 'm4b', narrator: 'Scott Brick' })]
  assert.deepEqual(rank(list.slice(0, 6)).map((x) => x.guid), ['more', 'one', 'pack', 'high', 'low', 'flac'])
  assert.deepEqual(readBy(list, 'simon vance').filter((x) => !x.acceptable).map((x) => [x.guid, x.reasons[0]]), [['other', 'Read by Scott Brick']])
})

test('files of a pack: only what is called after the book, or nothing', () => {
  const pick = (names: string[], book: Wanted = empire, title = 'Mistborn Trilogy - Brandon Sanderson') => {
    const got = pickFiles(names.map((name) => ({ name })), title, book, 'Michael Kramer')
    return 'files' in got ? got.files : got.refused
  }
  const discs = ['P/01 - The Final Empire/CD1/01.mp3', 'P/01 - The Final Empire/CD2/01.mp3', 'P/02 - The Well of Ascension/01.mp3', 'P/01 - The Final Empire/CD1/cover.jpg', 'P/readme.txt']
  assert.deepEqual(pick(discs), [discs[0], discs[1], discs[3]])
  assert.deepEqual(pick(['P/The Final Empire.m4b', 'P/The Well of Ascension.m4b']), ['P/The Final Empire.m4b'])
  assert.deepEqual(pick(['P/The Final Empire - Part 1.mp3', 'P/The Final Empire - Part 2.mp3', 'P/The Hero of Ages.mp3']), ['P/The Final Empire - Part 1.mp3', 'P/The Final Empire - Part 2.mp3'])
  // both formats: heard once
  assert.deepEqual(pick(['P/The Final Empire/a.m4b', 'P/The Final Empire/a.mp3', 'P/Other/b.mp3']), ['P/The Final Empire/a.m4b'])
  // the series and the number, when the position is known
  const known = { ...empire, position: 1, series: 'Mistborn' }
  assert.deepEqual(pick(['P/Mistborn 1/01.mp3', 'P/Mistborn 2/01.mp3'], known), ['P/Mistborn 1/01.mp3'])
  assert.deepEqual(pick(['P/Book 1/01.mp3', 'P/Book 2/01.mp3'], known), ['P/Book 1/01.mp3'])
  // a pack called like its first book
  assert.deepEqual(pick(['Dune/Dune/a.mp3', 'Dune/Dune Messiah/a.mp3'], dune, 'Dune Series - Frank Herbert'), ['Dune/Dune/a.mp3'])
  for (const unclear of [['P/01.mp3', 'P/02.mp3'], ['P/A/The Final Empire/1.mp3', 'P/B/The Final Empire/1.mp3'], ['P/The Final Empire/Book A/1.mp3', 'P/The Final Empire/Book B/1.mp3'], ['P/Mistborn Trilogy.m4b'], ['P/1/01.mp3', 'P/2/01.mp3']])
    assert.match(String(pick(unclear)), /holds several books/, unclear[0])
  assert.match(String(pick(['P/a.epub'])), /no audio/)
  // one book: all of it
  assert.deepEqual(pick(['X/1.mp3', 'X/2.mp3', 'X/x.jpg', 'X/x.nfo'], empire, 'The Final Empire - Brandon Sanderson'), ['X/1.mp3', 'X/2.mp3', 'X/x.jpg'])
})

test('where it goes: plain names, never inside a book that is there, files in order in one folder', () => {
  const book = { ...dune, series: 'Dune' }
  assert.deepEqual(destination(book, 'Simon Vance', []), ['Frank Herbert', 'Dune', 'Dune {Simon Vance}'])
  assert.deepEqual(destination(book, 'Simon Vance', ['Frank Herbert/Dune']), ['Frank Herbert', 'Dune {Simon Vance}'])
  assert.deepEqual(destination({ ...dune, title: '../a/b: {c}?', author: '..' }, 'X/Y', []), ['Unknown', 'a b c {X Y}'])
  assert.deepEqual(filedAs(['P/B/CD2/01.mp3', 'P/B/CD1/10.mp3', 'P/B/CD1/2.MP3']).map((f) => f.as), ['CD1 - 2.mp3', 'CD1 - 10.mp3', 'CD2 - 01.mp3'])
  assert.deepEqual(filedAs(['a.m4b']), [{ from: 'a.m4b', as: 'a.m4b' }])
  assert.deepEqual(filedAs([`P/${'é'.repeat(130)}.mp3`]).map((f) => f.as), ['0001.mp3'])
  assert.ok(isEditionOf({ title: 'Track 1', author: null, narrator: null, folder: 'Frank Herbert/Dune {Simon Vance}' }, dune, 'Simon Vance'), 'by its folder')
  assert.ok(!isEditionOf({ title: 'Dune', author: 'Frank Herbert', narrator: 'Scott Brick', folder: 'Frank Herbert/Dune' }, dune, 'Simon Vance'))
})
