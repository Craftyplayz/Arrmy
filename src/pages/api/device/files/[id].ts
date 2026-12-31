// In pages/ and not app/: Next takes Content-Length off every answer of an app route, and a device needs it to resume.
import { pipeline } from 'node:stream/promises'
import type { NextApiRequest, NextApiResponse } from 'next'
import type { Account } from '../../../../lib/accounts.ts'
import { openFile } from '../../../../lib/devices/files.ts'
import { deviceAccount } from '../../../../lib/devices/index.ts'
import { rangeStart } from '../../../../lib/devices/rules.ts'

export const config = { api: { bodyParser: false, responseLimit: false } }

const MAX_DOWNLOADS = 3, IDLE = 60_000
/** Downloads going on, by account. */
const running = new Map<number, number>()

const refuse = (response: NextApiResponse, status: number, error: string, headers = {}) =>
  void response.writeHead(status, { 'Content-Type': 'application/json', ...headers }).end(JSON.stringify({ error }))

/** The file, or the rest of it from "Range: bytes=N-" on. */
export default async function handler(request: NextApiRequest, response: NextApiResponse): Promise<void> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return refuse(response, 405, 'method', { Allow: 'GET, HEAD' })
  const account = await deviceAccount(request.headers.authorization)
  if (!account) return refuse(response, 401, 'token')
  const already = running.get(account.id) ?? 0
  if (already >= MAX_DOWNLOADS) return refuse(response, 429, 'tries')
  running.set(account.id, already + 1)
  try {
    await send(account, request, response)
  } finally {
    const left = running.get(account.id)! - 1
    if (left) running.set(account.id, left)
    else running.delete(account.id)
  }
}

async function send(account: Account, request: NextApiRequest, response: NextApiResponse): Promise<void> {
  const file = await openFile(account, String(request.query.id))
  if (!file) return refuse(response, 404, 'file')
  const { handle, size, etag } = file, condition = request.headers['if-range']
  try {
    // the file was replaced since the device got its first part: all of it again
    const from = condition === undefined || condition === etag ? rangeStart(request.headers.range) : undefined, start = from ?? 0
    if (start >= size) return refuse(response, 416, 'range', { 'Content-Range': `bytes */${size}`, ETag: etag })
    response.writeHead(from === undefined ? 200 : 206, {
      'Content-Type': 'application/octet-stream', 'Content-Length': size - start, 'Accept-Ranges': 'bytes', ETag: etag, 'Cache-Control': 'private, no-store, no-transform',
      ...(from !== undefined && { 'Content-Range': `bytes ${start}-${size - 1}/${size}` }),
    })
    if (request.method === 'HEAD') return void response.end()
    response.setTimeout(IDLE, () => response.destroy())
    // a device that goes away is no error: it resumes later
    await pipeline(handle.createReadStream({ start, end: size - 1 }), response).catch(() => {})
  } finally {
    await handle.close().catch(() => {})
  }
}
