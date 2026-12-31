import { request } from 'node:http'

/** A POST that may take minutes: fetch gives up after 5 without an answer, and moving the VPN can take longer. */
export const post = (url, { body = '', headers = {}, timeout }) => new Promise((ok, fail) => {
  const req = request(url, { method: 'POST', headers: { ...headers, 'Content-Length': Buffer.byteLength(body) } }, (res) => {
    let text = ''
    res.setEncoding('utf8').on('data', (part) => (text += part)).on('end', () => ok({ ok: res.statusCode < 300, status: res.statusCode, text })).on('error', fail)
  })
  const timer = setTimeout(() => req.destroy(new Error('it took too long')), timeout)
  req.on('error', fail).on('close', () => clearTimeout(timer)).end(body)
})
