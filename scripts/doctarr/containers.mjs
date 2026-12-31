// Containers, through docker-control. This container cannot reach Docker in any other way.
import { post } from './post.mjs'

export function containers(env) {
  const ask = async (...path) => {
    const { text } = await post(`${env.DOCKER_CONTROL_URL || 'http://docker-control:7998'}/${path.map((p) => encodeURIComponent(p ?? '')).join('/')}`, {
      headers: { Authorization: `Bearer ${env.DOCKER_CONTROL_TOKEN}` }, timeout: 560_000,
    }).catch((error) => { throw new Error(`docker-control does not answer: ${error.code ?? error.message}`) })
    const { result, error } = JSON.parse(text)
    if (error) throw new Error(error)
    return result
  }
  return {
    list: () => ask('list'),
    logs: (service, lines) => ask('logs', service, String(lines)),
    restart: (service) => ask('restart', service),
    recreate: (service) => ask('recreate', service),
    rollback: (service) => ask('rollback', service),
    /** While its config file is edited: some apps write their own copy back when they stop. */
    async whileStopped(service, change) {
      await ask('stop', service)
      try { change() } finally { await ask('start', service) }
    },
  }
}
