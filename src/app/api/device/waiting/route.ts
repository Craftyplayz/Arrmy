import { waitingFiles } from '../../../../lib/devices/files.ts'
import { forDevice } from '../../../../lib/devices/index.ts'

export const GET = forDevice(async (account) => Response.json({ files: await waitingFiles(account) }, { headers: { 'Cache-Control': 'no-store' } }))
