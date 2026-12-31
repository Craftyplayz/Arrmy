import type { ReadableStream } from 'node:stream/web'
import type { Account } from '../../../../../lib/accounts.ts'
import { accountOrRefusal } from '../../../../../lib/auth/session.ts'
import { cancelUpload, completeUpload, Refused, startUpload, uploadChunk } from '../../../../../lib/manual/index.ts'
import { smallBody } from '../../../../../lib/smallBody.ts'
import { positiveId } from '../../../../requests/view.ts'

type Context = { params: Promise<{ id: string }> }

/** For the Admin alone, from Arrmy's own pages. Its errors may say what an app said. */
const handle = (work: (admin: Account, id: number, request: Request) => Promise<object>) => async (request: Request, { params }: Context) => {
  const admin = await accountOrRefusal(request, 'admin')
  if (admin instanceof Response) return admin
  const id = positiveId((await params).id)
  if (id === null) return Response.json({ error: 'That Request is not known.' }, { status: 404 })
  try {
    return Response.json(await work(admin, id, request))
  } catch (error) {
    const { status, received } = error instanceof Refused ? error : { status: 400, received: undefined }
    return Response.json({ error: (error as Error).message, received }, { status })
  }
}

/** Starts or goes on: { name, size, book }. */
export const POST = handle(async (admin, id, request) => {
  const body = await smallBody(request, 10_000)
  let file: { name?: unknown; size?: unknown; book?: unknown } | undefined
  try { file = JSON.parse(body?.toString('utf8') ?? '') } catch {} // answered below
  if (typeof file?.name !== 'string' || typeof file.size !== 'number') throw new Refused('That is not a file.')
  return { received: await startUpload(admin, id, { name: file.name, size: file.size, bookId: positiveId(file.book) }) }
})

/** The next bytes, as they are, from ?offset= on. */
export const PUT = handle(async (admin, id, request) => {
  const offset = new URL(request.url).searchParams.get('offset') ?? ''
  if (!/^\d{1,15}$/.test(offset)) throw new Refused('The offset is missing.')
  return { received: await uploadChunk(admin, id, Number(offset), request.body as ReadableStream | null) }
})

/** The file is complete. */
export const PATCH = handle(async (admin, id) => (await completeUpload(admin, id), { ok: true }))

export const DELETE = handle(async (admin, id) => (await cancelUpload(admin, id), { ok: true }))
