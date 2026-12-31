// The AudioBook Bay relay. LazyLibrarian's AudioBook Bay search points here: the site refuses its user agent and is
// only reachable through the VPN. It is its own server, not a Next.js route: LazyLibrarian asks to switch to HTTP/2
// (h2c) on book pages, which Next's server leaves hanging, while Node's plain server answers in HTTP/1.1.
// The port is not published; the token in the address is checked anyway.
import { timingSafeEqual } from 'node:crypto'
import { createServer, request, type IncomingMessage, type Server } from 'node:http'
import type { Socket } from 'node:net'
import { connect as tlsConnect } from 'node:tls'
import { ABB_RELAY_PORT, abbToken } from '../../../scripts/lazylibrarian.mjs'
import { env } from '../env.ts'

const BROWSER = 'Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0'
const MAX_BYTES = 5 * 1024 * 1024

export type Upstream = {
  host: string
  proxy: string
  /** TLS to the site, inside the proxy's tunnel; the tests leave it off. */
  secure?: (socket: Socket, host: string) => Socket
  timeout?: number
}
type Page = { status: number; type: string; location?: string; body: Buffer }

/** The path and query to ask AudioBook Bay for, or the HTTP status to answer instead. */
export function upstreamPath(url: string, token: string): string | 400 | 403 {
  const [path, ...query] = url.split('?')
  const [root, prefix, given, ...rest] = path!.split('/')
  const a = Buffer.from(given ?? ''), b = Buffer.from(token)
  if (root !== '' || prefix !== 'abb' || a.length !== b.length || !timingSafeEqual(a, b)) return 403
  // LazyLibrarian joins the host and a page link with a slash, so book pages arrive as /abb/<token>//abss/<slug>/
  const parts = rest.filter(Boolean)
  // checked as sent, so nothing is normalised first: page names only, no "..", no scheme, nothing encoded
  if (!parts.every((p) => /^[\w.-]+$/.test(p) && p !== '.' && p !== '..')) return 400
  const page = `/${parts.join('/')}${parts.length && path!.endsWith('/') ? '/' : ''}`
  return query.length ? `${page}?${query.join('?')}` : page
}

/** One GET through the proxy's CONNECT tunnel. */
async function get(path: string, { host, proxy, secure = (socket, servername) => tlsConnect({ socket, servername }) }: Upstream, signal: AbortSignal): Promise<Page> {
  const { hostname, port } = new URL(proxy)
  const tunnel = await new Promise<Socket>((resolve, reject) => {
    request({ host: hostname, port, method: 'CONNECT', path: `${host}:443`, headers: { Host: `${host}:443` }, signal })
      .on('connect', (response, socket) => {
        if (response.statusCode === 200) return resolve(socket)
        socket.destroy()
        reject(new Error(`the VPN proxy answered ${response.statusCode}`))
      })
      .on('error', reject)
      .end()
  })
  try {
    const socket = secure(tunnel, host)
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      request({ createConnection: () => socket, path, headers: { Host: host, 'User-Agent': BROWSER, Accept: 'text/html', Connection: 'close' }, signal })
        .on('response', resolve)
        .on('error', reject)
        .end()
    })
    const parts: Buffer[] = []
    let size = 0
    for await (const part of response) {
      if ((size += part.length) > MAX_BYTES) throw new Error('the page is too large')
      parts.push(part)
    }
    if (!response.complete) throw new Error('the page was cut off')
    return { status: response.statusCode!, type: response.headers['content-type'] ?? 'text/html', location: response.headers.location, body: Buffer.concat(parts) }
  } finally {
    tunnel.destroy()
  }
}

/** The page, following redirects that stay on the site. Up to 3 tries: some VPN servers drop 1 connection in 10. */
export async function abbFetch(path: string, upstream: Upstream): Promise<Page> {
  if (!/^[a-z0-9.-]+$/i.test(upstream.host)) throw new Error('ABB_HOST is a domain name, without https:// or a path')
  const signal = AbortSignal.timeout(upstream.timeout ?? 30_000)
  for (let attempt = 1, redirects = 0; ; ) {
    try {
      const page = await get(path, upstream, signal)
      if (page.status < 300 || page.status >= 400 || !page.location || redirects++ >= 3) return page
      const next = new URL(page.location, `https://${upstream.host}${path}`)
      if (next.hostname !== upstream.host.toLowerCase()) return page
      path = next.pathname + next.search
    } catch (error) {
      if (attempt++ >= 3 || signal.aborted) throw error
    }
  }
}

export function startAbbRelay(port = ABB_RELAY_PORT, upstream = (): Upstream => ({ host: env.ABB_HOST, proxy: env.ABB_PROXY })): Server {
  return createServer(async (req, res) => {
    try {
      const path = req.method !== 'GET' ? 405 : !env.SESSION_SECRET ? 403 : upstreamPath(req.url ?? '', abbToken(env.SESSION_SECRET))
      if (typeof path === 'number') return void res.writeHead(path).end()
      const page = await abbFetch(path, upstream())
      // a redirect that was not followed leaves the site: LazyLibrarian must not follow it around the VPN
      if (page.status >= 300 && page.status < 400) return void res.writeHead(502).end('AudioBook Bay redirected elsewhere')
      res.writeHead(page.status, { 'Content-Type': page.type }).end(page.body)
    } catch (error) {
      console.error(`[abb] ${(error as Error).message}`)
      res.writeHead(502).end(`AudioBook Bay: ${(error as Error).message}`)
    }
  })
    .on('error', (error) => console.error(`[abb] ${error.message}`))
    .listen(port)
}
