import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { test } from 'node:test'
import { adminMessages, clickOf, signedByDiscord } from '../src/lib/discord/rules.ts'

test('only what Discord signed, just now, gets in', () => {
  const pair = () => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519')
    return { hex: publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex'), privateKey }
  }
  const discord = pair(), other = pair()
  const now = 1_800_000_000_000, time = String(now / 1000)
  const body = Buffer.from('{"type":1}')
  const signature = (at = time, key = discord.privateKey) => sign(null, Buffer.concat([Buffer.from(at), body]), key).toString('hex')
  assert.equal(signedByDiscord(body, signature(), time, discord.hex, now), true)
  assert.equal(signedByDiscord(Buffer.from('{"type":3}'), signature(), time, discord.hex, now), false, 'tampered body')
  assert.equal(signedByDiscord(body, signature(), String(now / 1000 + 1), discord.hex, now), false, 'tampered time')
  assert.equal(signedByDiscord(body, signature(), time, other.hex, now), false, 'wrong key')
  const old = String(now / 1000 - 301)
  assert.equal(signedByDiscord(body, signature(old), old, discord.hex, now), false, 'stale')
  for (const [s, t, k] of [[null, time, discord.hex], [signature(), null, discord.hex], [signature(), time, undefined], ['00', time, discord.hex], [signature(), time, 'zz']] as const)
    assert.equal(signedByDiscord(body, s, t, k, now), false)
})

test('only the Admin decides and only the Admin is heard', () => {
  const click = (id: string | undefined, custom_id = 'go:7') => ({ type: 3, data: { custom_id }, member: { user: { id } } })
  assert.deepEqual(clickOf(click('1'), '1'), { go: true, askId: 7 })
  assert.deepEqual(clickOf(click('1', 'no:7'), '1'), { go: false, askId: 7 })
  assert.equal(clickOf(click('2'), '1'), 'refused')
  assert.equal(clickOf(click(undefined), undefined), 'refused', 'no Admin set up')
  assert.equal(clickOf(click('1', 'go:7; x'), '1'), null)
  assert.equal(clickOf({ ...click('1'), type: 2 }, '1'), null)

  const m = (id: string, author: string) => ({ id, content: id, author: { id: author } })
  const found = [m('1000000000000000003', '1'), m('1000000000000000002', '2'), m('999999999999999999', '1')]
  const read = adminMessages(found, '1', '5')
  assert.deepEqual([read.messages.map((x) => x.id), read.cursor], [['999999999999999999', '1000000000000000003'], '1000000000000000003'])
  assert.deepEqual(adminMessages([m('9', 'x')], undefined, '5').messages, [])
  assert.equal(adminMessages([], '1', '5').cursor, '5')
})
