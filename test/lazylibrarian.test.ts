import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, test } from 'node:test'
import { lazylibrarian as client } from '../src/lib/apps/lazylibrarian.ts'
import { lazylibrarian } from '../src/lib/wiring/lazylibrarian.ts'
import { libgenToken } from '../scripts/lazylibrarian.mjs'

Object.assign(process.env, { SESSION_SECRET: 's', QBIT_PASSWORD: 'qpw', LAZYLIBRARIAN_API_KEY: 'k'.repeat(32) })

test('LazyLibrarian: settings are written once, errors say what it said', async () => {
  const config: Record<string, string> = { DESTINATION_COPY: '', IMP_RENAME: '1' }
  const writes: string[] = []
  const gen: Record<string, unknown> = { NAME: 'GEN_0', DISPNAME: 'LibGen', ENABLED: '', HOST: 'https://libgen.li', SEARCH: 'index.php', DLPRIORITY: '0' }
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (d) => (body += d)).on('end', () => {
      const form = new URLSearchParams(body)
      assert.equal(form.get('apikey'), 'k'.repeat(32))
      assert.equal(req.url, '/api')
      const cmd = form.get('cmd'), name = form.get('name')!
      if (cmd === 'readCFG') return res.end(`[${config[name] ?? ''}]`)
      if (cmd === 'writeCFG') {
        writes.push(name)
        config[name] = form.get('value') === '0' ? '' : form.get('value')! // a switch that is off reads as ''
        return res.end('OK')
      }
      if (cmd === 'listDirectProviders') return res.end(JSON.stringify([gen, { NAME: 'BOK', ENABLED: false }]))
      if (cmd === 'changeProvider') {
        writes.push(`changeProvider ${form.get('NAME')}`)
        for (const [k, v] of form) if (!['cmd', 'apikey', 'NAME'].includes(k)) gen[k] = k === 'ENABLED' ? v === 'True' : v
        return res.end(JSON.stringify({ Success: true, Data: 'Changed GEN_0' }))
      }
      if (cmd === 'queueBook') return res.end('Invalid id: x')
      res.end(JSON.stringify({ Success: false, Data: '', Error: { Code: 401, Message: 'Incorrect API key' } }))
    })
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  after(() => server.close())
  process.env.LAZYLIBRARIAN_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  await lazylibrarian()
  assert.equal(config.IMP_RENAME, '')
  assert.equal(config.DESTINATION_COPY, '1')
  assert.ok(writes.includes('ABB_HOST'))
  assert.deepEqual([config.EBOOK_WANTED_FORMATS, config.DELETE_OTHER_FORMATS], ['epub', '1']) // mobi and azw3 become epub
  assert.ok(writes.includes('changeProvider GEN_0'))
  assert.deepEqual([gen.ENABLED, gen.HOST], [true, `http://arrmy:3001/libgen/${libgenToken('s')}`])
  writes.length = 0
  await lazylibrarian()
  assert.deepEqual(writes, [])
  await assert.rejects(client.queueBook('x', 'eBook'), /Invalid id: x/)
  await assert.rejects(client.getHistory(), /Incorrect API key/)
})
