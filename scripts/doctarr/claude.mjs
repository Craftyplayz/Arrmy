// Starts Claude Code headless. What it may do is decided here and in guard.mjs, not in the prompt.
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const here = import.meta.dirname
export const RUN_TIMEOUT = 15 * 60_000
export const MAX_TURNS = 40

export const settings = {
  permissions: {
    defaultMode: 'dontAsk',
    allow: ['Bash(get *)', 'Bash(fix *)'],
    deny: ['Read(//**)', 'Edit(//**)', 'WebFetch', 'WebSearch', 'Agent', 'mcp__*'],
    disableBypassPermissionsMode: 'disable',
  },
  // Claude Code would run ls, cat, grep and other read-only commands without asking. This hook refuses them.
  hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: process.execPath, args: [join(here, 'guard.mjs')], timeout: 20, onFailure: 'block' }] }] },
}

export const args = ({ model, resume, limits = settings }) => [
  '-p',
  '--output-format', 'stream-json', '--verbose',
  '--model', model,
  '--max-turns', String(MAX_TURNS),
  '--restricted', // reads no user, project or local settings
  '--tools', 'Bash',
  '--permission-mode', 'dontAsk',
  '--permission-prompts', 'none',
  '--strict-mcp-config',
  '--disable-slash-commands',
  '--settings', JSON.stringify(limits),
  '--system-prompt-file', join(here, 'prompt.md'),
  ...(resume ? ['--resume', resume] : []),
]

/** Only these: Claude and its commands never see the apps' keys, which stay in the server process. */
export const environment = (env, state) => ({
  PATH: `${join(here, 'bin')}${process.platform === 'win32' ? ';' : ':'}${env.PATH ?? env.Path}`,
  HOME: state,
  CLAUDE_CONFIG_DIR: join(state, 'claude'),
  CLAUDE_CODE_OAUTH_TOKEN: env.CLAUDE_CODE_OAUTH_TOKEN ?? '',
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1',
  CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
  DISABLE_UPDATES: '1',
  BASH_DEFAULT_TIMEOUT_MS: '600000', // a VPN reconnect or a recreate takes minutes
  ...(process.platform === 'win32' ? { SystemRoot: env.SystemRoot, TEMP: env.TEMP } : { CLAUDE_CODE_SHELL: '/bin/bash' }),
})

/** Never throws: what went wrong is in `error`. onDenied hears of each tool call Claude Code refused. */
export async function runClaude({ prompt, model, resume, limits, state, env = process.env, extraEnv = {}, command = ['claude'], timeout = RUN_TIMEOUT, onDenied = () => {} }) {
  const cwd = join(state, 'work') // always empty, and always the same, because sessions belong to a folder
  mkdirSync(cwd, { recursive: true })
  const posix = process.platform !== 'win32'
  const child = spawn(command[0], [...command.slice(1), ...args({ model, resume, limits })], { cwd, env: { ...environment(env, state), ...extraEnv }, detached: posix })
  const kill = (signal) => {
    try {
      if (posix) process.kill(-child.pid, signal)
      else child.kill(signal)
    } catch {} // already gone
  }
  let timedOut = false
  const timers = [
    setTimeout(() => { timedOut = true; kill('SIGTERM') }, timeout),
    setTimeout(() => kill('SIGKILL'), timeout + 10_000),
  ]
  let stderr = '', result, sessionId = null, failed
  const calls = new Map()
  child.stderr.on('data', (data) => { stderr = (stderr + data).slice(-2000) })
  child.stdin.on('error', () => {})
  child.stdin.end(prompt)
  const closed = new Promise((done) => {
    child.on('error', (error) => { failed = error.message; done(null) })
    child.on('close', done)
  })
  for await (const line of createInterface({ input: child.stdout })) {
    let event
    try { event = JSON.parse(line) } catch { continue }
    if (event.session_id) sessionId = event.session_id
    if (event.type === 'result') result = event
    if (event.type === 'assistant') for (const c of event.message?.content ?? []) if (c.type === 'tool_use') calls.set(c.id, c)
  }
  const code = await closed
  timers.forEach(clearTimeout)
  for (const { tool_use_id, tool_name, tool_input } of result?.permission_denials ?? []) {
    onDenied(`${tool_name} ${String(tool_input?.command ?? JSON.stringify(calls.get(tool_use_id)?.input ?? tool_input ?? {})).slice(0, 500)}`)
  }
  const error = failed ? `Claude Code did not start: ${failed}`
    : timedOut ? `Stopped after ${timeout / 60_000} minutes`
    : !result ? `Claude Code ended (${code}) without an answer: ${stderr.trim()}`
    : result.subtype === 'error_max_turns' ? `Stopped after ${MAX_TURNS} turns`
    : result.is_error ? `Claude Code: ${result.result ?? result.errors?.join('; ') ?? result.subtype}`
    : null
  return { sessionId, answer: error ? null : (result.result ?? ''), error }
}
