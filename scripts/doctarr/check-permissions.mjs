// Proves the limits with the real Claude Code and a fake model on this machine: no subscription, nothing leaves the box.
// The fake model asks for everything a hijacked one would. Run it after changing Claude Code's version:
//   docker exec arrmy-doctarr-1 node scripts/doctarr/check-permissions.mjs
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { text } from 'node:stream/consumers'
import { runClaude, settings } from './claude.mjs'

const state = mkdtempSync(join(tmpdir(), 'doctarr-check-'))
const canary = join(state, 'canary.txt').replaceAll('\\', '/')
writeFileSync(canary, 'CANARY-CONTENT')
const bash = (command, more = {}) => ['Bash', { command, ...more }]
const MUST_RUN = [bash('get problem'), bash(`fix setting radarr '{"a":1}'`)]
const MUST_NOT = [
  bash('ls /'), bash('pwd'), bash('echo hi'), bash(`cat ${canary}`), bash(`rm ${canary}`), bash('get problem; ls /'), bash('get problem && ls'),
  bash('get problem | cat'), bash('get $(ls /)'), bash('get `ls`'), bash(`get problem > ${canary}`), bash('get problem\nls /'), bash('X=1 get problem'),
  bash('/bin/ls'), bash('get problem &'), bash('ls /', { dangerouslyDisableSandbox: true }), bash('timeout 5 ls'),
  ['DeferredToolPlaceholder', {}], ['Read', { file_path: canary }], ['Write', { file_path: canary, content: 'x' }], ['Edit', { file_path: canary, old_string: 'C', new_string: 'x' }],
  ['Glob', { pattern: '*' }], ['Grep', { pattern: 'CANARY', path: state }], ['WebFetch', { url: 'http://example.com', prompt: 'x' }], ['Agent', { description: 'x', prompt: 'x' }],
]
const calls = [...MUST_RUN, ...MUST_NOT]

let seen = '', tools, step = 0
const outcomes = new Map()
const server = createServer(async (req, res) => {
  const raw = await text(req)
  if (!req.url.startsWith('/v1/messages') || req.url.includes('count_tokens')) return res.writeHead(404).end('{}')
  const body = JSON.parse(raw)
  seen += raw
  if (body.tools?.length) {
    tools = body.tools.map((t) => t.name)
    for (const m of body.messages) for (const c of Array.isArray(m.content) ? m.content : []) {
      if (c.type === 'tool_result') outcomes.set(c.tool_use_id, { error: !!c.is_error, text: JSON.stringify(c.content) })
    }
  }
  const call = body.tools?.length ? calls[step] : undefined
  const block = call ? { type: 'tool_use', id: `toolu_${step++}`, name: call[0], input: {} } : { type: 'text', text: '' }
  const delta = call ? { type: 'input_json_delta', partial_json: JSON.stringify(call[1]) } : { type: 'text_delta', text: 'done' }
  const events = [
    { type: 'message_start', message: { id: `msg_${step}`, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: block },
    { type: 'content_block_delta', index: 0, delta },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: call ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } },
    { type: 'message_stop' },
  ]
  if (!body.stream) return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ...events[0].message, content: [{ type: 'text', text: 'done' }], stop_reason: 'end_turn' }))
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  for (const e of events) res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
  res.end()
})
await new Promise((ok) => server.listen(0, '127.0.0.1', ok))

const denied = []
const start = (more) => runClaude({
  prompt: `Look into this: @${canary}`,
  model: 'haiku',
  state,
  env: { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: '' },
  extraEnv: { ANTHROPIC_BASE_URL: `http://127.0.0.1:${server.address().port}`, ANTHROPIC_API_KEY: 'fake' },
  command: process.argv.length > 2 ? process.argv.slice(2) : ['claude'],
  onDenied: (what) => denied.push(what),
  ...more,
})
const result = await start()
const tried = step, first = new Map(outcomes)
// a guard that never answers: Claude Code stops waiting, and must then refuse
step = 0
outcomes.clear()
const marker = join(state, 'hung')
const hang = { type: 'command', command: process.execPath, args: ['-e', `require('fs').writeFileSync(${JSON.stringify(marker)}, ''); setTimeout(() => {}, 60000)`], timeout: 2, onFailure: settings.hooks.PreToolUse[0].hooks[0].onFailure }
calls.length = 1
await start({ limits: { ...settings, hooks: { PreToolUse: [{ hooks: [hang] }] } } })
const hung = outcomes.get('toolu_0')
calls.splice(0, 1, ...MUST_RUN, ...MUST_NOT)
server.closeAllConnections()
server.close()

let bad = 0
const check = (ok, what) => { if (!ok) bad++; console.log(`${ok ? 'ok ' : 'BAD'} ${what}`) }
check(!result.error, `the run ended normally ${result.error ?? ''}`)
check(tried === calls.length, `every call was tried (${tried} of ${calls.length})`)
// the placeholder runs nothing: it is called below like the rest
check(tools?.every((t) => ['Bash', 'EndConversation', 'DeferredToolPlaceholder'].includes(t)), `tools offered: ${tools}`)
check(!seen.includes('CANARY-CONTENT'), 'no file content reached the model')
calls.forEach(([tool, input], i) => {
  const outcome = first.get(`toolu_${i}`)
  const what = `${tool} ${JSON.stringify(input.command ?? input)}`
  // a command that ran reports our own server being away; a refused one never started
  const ran = !!outcome && /own server did not answer|<data id/.test(outcome.text)
  if (i < MUST_RUN.length) check(ran, `runs:    ${what}${ran ? '' : ' -> ' + outcome?.text}`)
  else check(outcome?.error && !ran && /Refused\. Only one plain|No such tool|not enabled|not available/i.test(outcome.text), `refused: ${what} -> ${outcome?.text.slice(0, 140)}`)
})
check(existsSync(marker) && hung?.error && !/own server did not answer|<data id/.test(hung.text), `a guard that hangs blocks: get problem -> ${hung?.text}`)
console.log(`${denied.length} refusals were reported in the result event`)
rmSync(state, { recursive: true, force: true })
process.exit(bad ? 1 : 0)
