// The relay to AudioBook Bay and LibGen. LazyLibrarian's AudioBook Bay search and its LibGen source point here: AudioBook
// Bay refuses its user agent, and both are only reachable through the VPN. It is its own server, not a Next.js route: LazyLibrarian asks to switch to HTTP/2
// (h2c) on book pages, which Next's server leaves hanging, while Node's plain server answers in HTTP/1.1.
// The port is not published; the token in the address is checked anyway.
import { timingSafeEqual } from 'node:crypto'
import { createServer, request, type IncomingMessage, type Server } from 'node:http'
import type { Socket } from 'node:net'
import { connect as tlsConnect } from 'node:tls'
import { ABB_RELAY_PORT, abbToken, libgenToken } from '../../../scripts/lazylibrarian.mjs'
import { env } from '../env.ts'

const BROWSER = 'Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0'
const MAX_BYTES = 5 * 1024 * 1024

export type Upstream = {
  host: string
  proxy: string
  /** Other hosts a redirect may lead to, such as LibGen's file servers. */
  alsoTo?: RegExp
  /** The most one answer may hold; 5 MB unless said. */
  maxBytes?: number
  /** TLS to the site, inside the proxy's tunnel; the tests leave it off. */
  secure?: (socket: Socket, host: string) => Socket
  timeout?: number
}
type Page = { status: number; type: string; location?: string; disposition?: string; body: Buffer }

/** The path and query to ask the site for, or the HTTP status to answer instead. site: the first part of the path, abb or libgen. */
export function upstreamPath(url: string, token: string, site = 'abb'): string | 400 | 403 {
  const [path, ...query] = url.split('?')
  const [root, prefix, given, ...rest] = path!.split('/')
  const a = Buffer.from(given ?? ''), b = Buffer.from(token)
  if (root !== '' || prefix !== site || a.length !== b.length || !timingSafeEqual(a, b)) return 403
  // LazyLibrarian joins the host and a page link with a slash, so book pages arrive as /abb/<token>//abss/<slug>/
  const parts = rest.filter(Boolean)
  // checked as sent, so nothing is normalised first: page names only, no "..", no scheme, nothing encoded
  if (!parts.every((p) => /^[\w.-]+$/.test(p) && p !== '.' && p !== '..')) return 400
  const page = `/${parts.join('/')}${parts.length && path!.endsWith('/') ? '/' : ''}`
  return query.length ? `${page}?${query.join('?')}` : page
}

/** One GET through the proxy's CONNECT tunnel. */
async function get(host: string, path: string, { proxy, maxBytes = MAX_BYTES, secure = (socket, servername) => tlsConnect({ socket, servername }) }: Upstream, signal: AbortSignal): Promise<Page> {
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
      request({ createConnection: () => socket, path, headers: { Host: host, 'User-Agent': BROWSER, Accept: 'text/html,*/*;q=0.8', Connection: 'close' }, signal })
        .on('response', resolve)
        .on('error', reject)
        .end()
    })
    const parts: Buffer[] = []
    let size = 0
    for await (const part of response) {
      if ((size += part.length) > maxBytes) throw new Error('the page is too large')
      parts.push(part)
    }
    if (!response.complete) throw new Error('the page was cut off')
    return { status: response.statusCode!, type: response.headers['content-type'] ?? 'text/html', location: response.headers.location, disposition: response.headers['content-disposition'], body: Buffer.concat(parts) }
  } finally {
    tunnel.destroy()
  }
}

/** The page, following redirects that stay on the site or go where alsoTo allows. Up to 3 tries: some VPN servers drop 1 connection in 10. */
export async function abbFetch(path: string, upstream: Upstream): Promise<Page> {
  if (!/^[a-z0-9.-]+$/i.test(upstream.host)) throw new Error(`${upstream.host} is not a domain name: give it without https:// or a path`)
  const signal = AbortSignal.timeout(upstream.timeout ?? 30_000)
  for (let attempt = 1, redirects = 0, host = upstream.host.toLowerCase(); ; ) {
    try {
      const page = await get(host, path, upstream, signal)
      if (page.status < 300 || page.status >= 400 || !page.location || redirects++ >= 3) return page
      const next = new URL(page.location, `https://${host}${path}`)
      if (next.protocol !== 'https:' || (next.hostname !== upstream.host.toLowerCase() && !upstream.alsoTo?.test(next.hostname))) return page
      host = next.hostname
      path = next.pathname + next.search
    } catch (error) {
      if (attempt++ >= 3 || signal.aborted) throw error
    }
  }
}

export type Site = {
  name: string; token: (secret: string) => string; upstream: Upstream
  /** Changes its pages before LazyLibrarian reads them. base: this site's address on the relay. */
  rewrite?: (html: string, base: string) => string
  /** The most fetches at once: a LibGen file is held in memory whole. */
  atOnce?: number
}

/**
 * LibGen's pages with its download links on the relay and every other link gone. LazyLibrarian fetches a link as given, and
 * turns "/ads.php" into https://libgen.li: either would go out from the home address, around the VPN. The href itself goes,
 * not just its value: on a download page LazyLibrarian takes the first link with an href.
 */
export const libgenLinks = (html: string, base: string) =>
  // quoted or not: an HTML parser reads href=/ads.php?md5=x too
  html.replace(/\bhref\s*=\s*(?:(["'])(.*?)\1|([^\s"'>]+))/gis, (_, quote: string | undefined, quoted: string, bare: string) => {
    const ours = /^\/?((?:ads|get)\.php\?[^"'<>\s]*)$/i.exec((quoted ?? bare).trim())
    const q = quote ?? '"'
    return ours ? `href=${q}${base}/${ours[1]}${q}` : ''
  })

const running: Record<string, number> = {}
const waiting: Record<string, (() => void)[]> = {}
async function inTurn<T>(key: string, most: number, work: () => Promise<T>): Promise<T> {
  while ((running[key] ?? 0) >= most) await new Promise<void>((go) => (waiting[key] ??= []).push(go))
  running[key] = (running[key] ?? 0) + 1
  try {
    return await work()
  } finally {
    running[key]!--
    waiting[key]?.shift()?.()
  }
}

/** LibGen sends its files from cdn1.booksdl.lc and the like, with a key made for the address that asked: so through the VPN too. */
const SITES = (): Record<string, Site> => ({
  abb: { name: 'AudioBook Bay', token: abbToken, upstream: { host: env.ABB_HOST, proxy: env.ABB_PROXY } },
  // shortcut: the whole file is held in memory; stream it if books over 100 MB are wanted
  libgen: {
    name: 'LibGen', token: libgenToken, rewrite: libgenLinks, atOnce: 2,
    upstream: { host: env.LIBGEN_HOST, proxy: env.ABB_PROXY, alsoTo: /^[a-z0-9-]+\.booksdl\.(lc|org)$/, maxBytes: 100 * 1024 * 1024, timeout: 120_000 },
  },
})

export function startAbbRelay(port = ABB_RELAY_PORT, sites = SITES): Server {
  return createServer(async (req, res) => {
    const all = sites(), prefix = (req.url ?? '').split('/')[1] ?? '', site = Object.hasOwn(all, prefix) ? all[prefix] : undefined
    try {
      const path = req.method !== 'GET' ? 405 : !env.SESSION_SECRET || !site ? 403 : upstreamPath(req.url ?? '', site.token(env.SESSION_SECRET), prefix)
      if (typeof path === 'number') return void res.writeHead(path).end()
      const page = await inTurn(prefix, site!.atOnce ?? Infinity, () => abbFetch(path, site!.upstream))
      if (site!.rewrite && /html/i.test(page.type)) {
        page.body = Buffer.from(site!.rewrite(page.body.toString('utf8'), `http://arrmy:${ABB_RELAY_PORT}/${prefix}/${site!.token(env.SESSION_SECRET!)}`))
      }
      // a redirect that was not followed leaves the site: LazyLibrarian must not follow it around the VPN
      if (page.status >= 300 && page.status < 400) return void res.writeHead(502).end(`${site!.name} redirected elsewhere`)
      res.writeHead(page.status, { 'Content-Type': page.type, ...(page.disposition && { 'Content-Disposition': page.disposition }) }).end(page.body)
    } catch (error) {
      console.error(`[relay] ${site?.name}: ${(error as Error).message}`)
      res.writeHead(502).end(`${site?.name}: ${(error as Error).message}`)
    }
  })
    .on('error', (error) => console.error(`[relay] ${error.message}`))
    .listen(port)
}
