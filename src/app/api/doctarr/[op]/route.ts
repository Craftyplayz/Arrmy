import { doctarrApi } from '../../../../lib/doctarr/api.ts'

export const dynamic = 'force-dynamic'

// For the Doctarr's container only: doctarrApi() checks its token before anything else.
export const POST = async (request: Request, { params }: { params: Promise<{ op: string }> }) => doctarrApi(request, (await params).op)
