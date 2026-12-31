import { markDelivered } from '../../../../../../lib/devices/files.ts'
import { forDevice } from '../../../../../../lib/devices/index.ts'

type Context = { params: Promise<{ id: string }> }

export const POST = forDevice<Context>(async (account, _request, { params }) =>
  markDelivered(account, (await params).id) ? new Response(null, { status: 204 }) : Response.json({ error: 'file' }, { status: 404 }))
