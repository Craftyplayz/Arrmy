import assert from 'node:assert/strict'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, test } from 'node:test'
import { file, filer } from '../scripts/filer/server.mjs'

const dir = mkdtempSync(join(tmpdir(), 'arrmy-filer-')), roots = { torrents: join(dir, 'torrents'), library: join(dir, 'library') }
after(() => rmSync(dir, { recursive: true }))
beforeEach(() => {
  for (const root of Object.values(roots)) { rmSync(root, { recursive: true, force: true }); mkdirSync(root) }
  mkdirSync(join(roots.torrents, 'P'))
  writeFileSync(join(roots.torrents, 'P', 'a.mp3'), 'A')
  writeFileSync(join(roots.torrents, 'P', 'b.mp3'), 'B')
  writeFileSync(join(dir, 'secret.mp3'), 'S')
})
const FOLDER = ['Frank Herbert', 'Dune {Simon Vance}'], A = { from: 'P/a.mp3', as: 'a.mp3' }, B = { from: 'P/b.mp3', as: 'b.mp3' }

test('hard-links into a new folder, and finishes what a stop left half done', () => {
  assert.deepEqual(file({ folder: FOLDER, files: [A] }, roots), { folder: 'Frank Herbert/Dune {Simon Vance}', files: 1 })
  const target = join(roots.library, ...FOLDER)
  assert.equal(lstatSync(join(target, 'a.mp3')).ino, lstatSync(join(roots.torrents, 'P/a.mp3')).ino)
  file({ folder: FOLDER, files: [A, B] }, roots)
  assert.deepEqual(readdirSync(target), ['a.mp3', 'b.mp3'])
})

test('never writes into a folder that holds anything else, or inside another book', () => {
  const target = join(roots.library, ...FOLDER)
  mkdirSync(target, { recursive: true })
  writeFileSync(join(target, 'a.mp3'), 'mine')
  assert.throws(() => file({ folder: FOLDER, files: [A, B] }, roots), /holds something else/)
  assert.deepEqual([readFileSync(join(target, 'a.mp3'), 'utf8'), readdirSync(target)], ['mine', ['a.mp3']])
  for (const [name, inside] of [['Dune', 'Dune.m4b'], ['Emma', 'CD1'], ['Ulysses', 'Part - 2'], ['Hamlet', 'disk_3 of 4']]) {
    mkdirSync(join(roots.library, 'X', name!, inside!), { recursive: true })
    if (name === 'Dune') continue // a folder, whatever it is called
    assert.throws(() => file({ folder: ['X', name, `${name} {Y}`], files: [A] }, roots), /a book of its own/, name)
  }
  for (const name of ['a.m4b', 'a.wma', 'a.epub', 'a.aax', 'metadata.json']) {
    const book = join(roots.library, 'Y', name.replace('.', ' '))
    mkdirSync(book, { recursive: true })
    writeFileSync(join(book, name), 'x')
    assert.throws(() => file({ folder: ['Y', name.replace('.', ' '), 'T {N}'], files: [A] }, roots), /a book of its own/, name)
  }
  mkdirSync(join(roots.library, 'Z'))
  writeFileSync(join(roots.library, 'Z', 'author.JPG'), 'x')
  file({ folder: ['Z', 'T {N}'], files: [A] }, roots)
})

test('refuses names and sources that lead anywhere else, before anything is written', () => {
  const bad = (order: unknown) => assert.throws(() => file(order as never, roots), JSON.stringify(order))
  for (const folder of [['..', 'D {N}'], ['A', '..', 'D {N}'], ['A/B', 'D {N}'], ['A', 'Dune'], ['D {N}'], ['A', 'B', 'C', 'D {N}'], ['.a', 'D {N}'], ['A\\B', 'D {N}'], 'A', ['A', { a: 1 }], ['A'.repeat(300), 'D {N}']]) bad({ folder, files: [A] })
  for (const from of ['../secret.mp3', 'P/../../secret.mp3', '/etc/passwd', 'P', 'P/none.mp3', '', null, 'P//a.mp3', 'P/a.mp3\0']) bad({ folder: FOLDER, files: [{ from, as: 'a.mp3' }] })
  for (const as of ['../a.mp3', 'x/a.mp3', '.a.mp3', 'a.sh', 'a', 'a.mp3\n', null]) bad({ folder: FOLDER, files: [{ from: 'P/a.mp3', as }] })
  bad({ folder: FOLDER, files: [A, { from: 'P/b.mp3', as: 'A.mp3' }] })
  bad({ folder: FOLDER, files: [] })
  bad({ folder: FOLDER, files: [A, { from: 'P/none.mp3', as: 'c.mp3' }] })
  assert.throws(() => file(undefined, roots))
  assert.deepEqual(readdirSync(roots.library), [])
})

test('refuses a symlinked folder of a torrent or of the library', () => {
  const outside = join(dir, 'outside')
  mkdirSync(outside, { recursive: true })
  writeFileSync(join(outside, 'a.mp3'), 'S')
  // a junction needs no rights on Windows; elsewhere it is a symlink
  symlinkSync(outside, join(roots.torrents, 'L'), 'junction')
  assert.throws(() => file({ folder: FOLDER, files: [{ from: 'L/a.mp3', as: 'a.mp3' }] }, roots), /not a plain file/)
  symlinkSync(outside, join(roots.library, 'Frank Herbert'), 'junction')
  assert.throws(() => file({ folder: FOLDER, files: [A] }, roots), /is not a folder/)
  assert.deepEqual(readdirSync(outside), ['a.mp3'])
})

test('writes the metadata.json Audiobookshelf reads, once, and only of the known fields', () => {
  const metadata = { title: 'Dune', authors: ['Frank Herbert'], narrators: ['Simon Vance'], series: ['Dune #1'], publishedYear: '1965' }
  const target = join(roots.library, ...FOLDER)
  file({ folder: FOLDER, files: [A], metadata }, roots)
  assert.deepEqual(JSON.parse(readFileSync(join(target, 'metadata.json'), 'utf8')), metadata)
  file({ folder: FOLDER, files: [A, B], metadata }, roots) // what a stop left half done
  assert.deepEqual(readdirSync(target), ['a.mp3', 'b.mp3', 'metadata.json'])
  assert.throws(() => file({ folder: FOLDER, files: [A], metadata: { title: 'Other' } }, roots), /holds something else/)
  for (const bad of [null, 'x', { path: 'x' }, { title: 1 }, { authors: 'x' }]) assert.throws(() => file({ folder: ['X', 'T {N}'], files: [A], metadata: bad } as never, roots), /not what is known/, JSON.stringify(bad))
  assert.ok(!existsSync(join(roots.library, 'X')))
})

test('the server has one operation', async () => {
  const server = filer(roots)
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  after(() => server.close())
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`, log = [console.log, console.error] as const
  console.log = console.error = () => {}
  const send = (path: string, init: RequestInit) => fetch(url + path, init).then(async (r) => [r.status, await r.json()] as const)
  try {
    assert.equal((await send('/health', {}))[0], 200)
    assert.equal((await send('/file', {}))[0], 404)
    for (const path of ['/delete', '/file/x', '/']) assert.equal((await send(path, { method: 'POST', body: '{}' }))[0], 404)
    assert.equal((await send('/file', { method: 'POST', body: 'nonsense' }))[0], 400)
    assert.equal((await send('/file', { method: 'POST', body: 'x'.repeat(3 * 1024 * 1024) }).catch(() => [413]))[0], 413)
    assert.equal((await send('/file', { method: 'POST', body: JSON.stringify({ folder: FOLDER, files: [A] }) }))[0], 200)
    assert.ok(existsSync(join(roots.library, ...FOLDER, 'a.mp3')))
  } finally {
    [console.log, console.error] = log
  }
})
