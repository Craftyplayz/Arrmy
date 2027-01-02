// The Doctarr's own process: asks Arrmy for one Problem at a time, runs Claude Code on it, and carries out its `get` and
// `fix` commands. Once a night it updates the apps instead (updates.mjs). It listens on this container's loopback only; Arrmy is always the one being called.
import { createServer } from 'node:http'
import { text as readAll } from 'node:stream/consumers'
import { setTimeout as sleep } from 'node:timers/promises'
import { apps as makeApps } from './apps.mjs'
import { PORT } from './cli.mjs'
import { runClaude } from './claude.mjs'
import { backups, commands } from './commands.mjs'
import { containers as makeContainers } from './containers.mjs'
import { redactor } from './redact.mjs'
import { updates } from './updates.mjs'

const LIMIT = 28_000 // Claude Code cuts a command's output at about 30,000 characters

export function doctarr(env, { claude = ['claude'], port = PORT, state = '/state', stack = '/stack', backupDir = '/backups', extraEnv = {}, wait = undefined } = {}) {
  // the VPN and tunnel logins are not here at all, so they cannot leak
  const redact = redactor(Object.entries(env).filter(([name]) => /KEY|TOKEN|PASSWORD|SECRET/.test(name)).map(([, v]) => v))
  const docker = makeContainers(env)
  let run = null // the current run's id
  let busy = null // 'job' or 'updates': an investigation and the nightly updates never run together
  let queue = Promise.resolve() // one command at a time, even when Claude sends several together

  async function arrmy(op, data = {}) {
    const response = await fetch(`${env.ARRMY_URL || 'http://arrmy:3000'}/api/doctarr/${op}`, {
      method: 'POST', body: JSON.stringify(data), signal: AbortSignal.timeout(300_000),
      headers: { Authorization: `Bearer ${env.DOCTARR_TOKEN}`, 'Content-Type': 'application/json' },
    })
    const answer = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(answer.error ?? `Arrmy ${op}: ${response.status}`)
    return answer.result
  }
  /** What the run log must not lose: Arrmy may be restarting, perhaps because of the fix itself. */
  async function tell(op, data) {
    for (let attempt = 0; ; attempt++) {
      try { return await arrmy(op, data) } catch (error) {
        if (attempt >= 20) return console.error(`[doctarr] ${op} was not recorded: ${error.message}`)
        await sleep(Math.min(1000 * 2 ** attempt, 30_000))
      }
    }
  }
  const step = (kind, command, ok, result) => tell('step', { runId: run, kind, command: redact(command).slice(0, 1000), ok, result: redact(result).slice(0, 4000) })

  const does = commands({ apps: makeApps(env), docker, stack, backupDir, ask: (op, data) => arrmy(op, { ...data, runId: run }) })

  const nightly = updates({ env, docker, backupDir, redact, wait, tell: (data) => tell('update', data) })

  async function execute(verb, words) {
    if (!run) return [409, 'No run is active']
    let ok = true, result
    try { result = await does[verb](words) } catch (error) { ok = false; result = error.message }
    result = redact(result)
    await step(verb, [verb, ...words].join(' '), ok, result)
    return [ok ? 200 : 500, result.length > LIMIT ? `${result.slice(0, LIMIT)}\n(cut: ${result.length} characters in all; ask for less)` : result]
  }
  const server = createServer(async (req, res) => {
    const verb = req.url.slice(1)
    let status = 404, answer = 'Only get and fix'
    if (req.method === 'POST' && ['get', 'fix'].includes(verb)) {
      try {
        const words = JSON.parse(await readAll(req))
        ;[status, answer] = await (queue = queue.then(() => execute(verb, words), () => execute(verb, words)))
      } catch (error) { [status, answer] = [500, redact(error.message)] }
    }
    res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' }).end(answer)
  })

  async function work(job) {
    run = job.runId
    console.log(`[doctarr] run ${job.runId}: Problem ${job.problemId}, ${job.model}`)
    const refusals = []
    const before = queue
    const start = (prompt, resume) => runClaude({
      prompt, resume, model: job.model, state, env, extraEnv, command: claude,
      onDenied: (what) => { refusals.push(step('denied', what, false, 'Refused by the permission rules')) },
    })
    let outcome = await start(job.prompt, job.resume)
    // the conversation is gone (a new container): start again from the Problem
    if (job.resume && outcome.error && !refusals.length && queue === before) outcome = await start(job.freshPrompt)
    await queue // a fix that was still running when Claude stopped finishes first
    await Promise.all(refusals) // Arrmy takes no more steps once the run is done
    await tell('done', { runId: run, sessionId: outcome.sessionId, answer: outcome.answer && redact(outcome.answer), error: outcome.error && redact(outcome.error) })
    console.log(`[doctarr] run ${job.runId} ended${outcome.error ? `: ${redact(outcome.error)}` : ''}`)
    run = null
  }

  async function report() {
    const containers = await docker.list().catch((error) => { console.error(`[doctarr] ${error.message}`); return null })
    let backup = null
    try { backup = backups(backupDir)[0]?.at ?? null } catch (error) { console.error(`[doctarr] backups: ${error.message}`) }
    await arrmy('report', { containers, backup, updating: busy === 'updates' })
  }

  return {
    server, arrmy, report,
    listen: () => new Promise((ok) => server.listen(port, '127.0.0.1', ok)),
    /** Tonight's updates when they are due, otherwise the next job; true when it did something. One at a time. */
    async next(now = new Date()) {
      if (busy) return false
      const updating = nightly.due(now)
      busy = updating ? 'updates' : 'job'
      try {
        if (updating) {
          await report().catch(() => {}) // Arrmy must not take the restarts for Problems
          await nightly.run(now)
          return true
        }
        const job = await arrmy('job')
        if (job) await work(job)
        return !!job
      } finally { busy = null }
    },
  }
}

if (import.meta.main) {
  const env = process.env
  for (const name of ['DOCTARR_TOKEN', 'DOCKER_CONTROL_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN']) if (!env[name]) console.error(`[doctarr] ${name} is not set: the Doctarr cannot work properly until it is.`)
  const d = doctarr(env)
  await d.listen()
  const said = new Set() // each error once, not every few seconds
  const quietly = (what) => what().catch((error) => { if (!said.has(error.message)) { said.add(error.message); console.error(`[doctarr] ${error.message}`) } })
  void quietly(d.report)
  setInterval(() => quietly(d.report), 60_000)
  for (;;) {
    await quietly(d.next)
    await sleep(20_000)
  }
}
