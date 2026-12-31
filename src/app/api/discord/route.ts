import { interaction } from '../../../lib/discord/interactions.ts'

export const dynamic = 'force-dynamic'

// Open to the internet: interaction() checks Discord's signature before anything else.
export const POST = (request: Request) => interaction(request)
