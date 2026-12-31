import assert from 'node:assert/strict'
import { test } from 'node:test'
import { publicUrl } from '../src/lib/publicUrl.ts'

test('publicUrl', () => {
  assert.equal(publicUrl('radarr', '', 'example.com'), 'https://radarr.example.com')
  assert.equal(publicUrl('arrmy', '/requests/1', 'example.com'), 'https://arrmy.example.com/requests/1')
  delete process.env.PUBLIC_DOMAIN
  assert.equal(publicUrl('arrmy'), null)
  process.env.PUBLIC_DOMAIN = ''
  assert.equal(publicUrl('arrmy'), null)
})
