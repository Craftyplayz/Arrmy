// The only thing in the stack that has the Docker socket, which is root on the box. It takes an operation and a service name
// from the Doctarr and nothing more: no body is read, and nothing a caller sends ever reaches Docker.
import { createHash, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import { docker, overSocket } from './docker.mjs'

const PORT = 7998
const hash = (text) => createHash('sha256').update(text).digest()

export function control(token, does) {
  const OPS = {
    list: () => does.list(), logs: (service, lines) => does.logs(service, lines), record: (service) => does.record(service),
    stop: (service) => does.stop(service), start: (service) => does.start(service),
    restart: (service) => does.restart(service), recreate: (service) => does.recreate(service), rollback: (service) => does.rollback(service),
    update: (service) => does.update(service),
  }
  const LOOKS = ['list', 'logs']
  let queue = Promise.resolve() // one change at a time
  return createServer(async (req, res) => {
    const say = (status, result) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(result))
    if (!token || token.length < 16 || !timingSafeEqual(hash(req.headers.authorization ?? ''), hash(`Bearer ${token}`))) return say(404, { error: 'Not found' })
    const [, op, service, lines] = /^\/([a-z]{1,10})(?:\/([a-z-]{1,30}))?(?:\/(\d{1,3}))?$/.exec(req.url) ?? []
    if (req.method !== 'POST' || !op || !Object.hasOwn(OPS, op) || (lines && op !== 'logs')) return say(404, { error: 'No such operation' })
    try {
      const work = () => OPS[op](service, lines)
      const result = await (LOOKS.includes(op) ? work() : (queue = queue.then(work, work)))
      if (!LOOKS.includes(op)) console.log(`[docker-control] ${typeof result === 'string' ? result : `update ${service}: ${JSON.stringify(result)}`}`)
      say(200, { result })
    } catch (error) {
      if (!LOOKS.includes(op)) console.error(`[docker-control] ${op} ${service}: ${error.message}`)
      say(400, { error: error.message })
    }
  })
}

if (import.meta.main) {
  const token = process.env.DOCKER_CONTROL_TOKEN
  if (!token || token.length < 16) console.error('[docker-control] DOCKER_CONTROL_TOKEN is not set or is shorter than 16 characters: every request is refused.')
  const does = docker(overSocket('/var/run/docker.sock'), { records: process.env.RECORDS_DIR || '/records' })
  await does.recover().catch((error) => console.error(`[docker-control] ${error.message}`))
  control(token, does).listen(PORT, '0.0.0.0')
}
