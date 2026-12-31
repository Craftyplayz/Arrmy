import { performAsk } from '../doctarr/asks.ts'
import { claimAsk, getAsk } from '../doctarr/store.ts'
import { env } from '../env.ts'
import { enqueue, flushOutbox } from './threads.ts'
import { clickOf, type Interaction, signedByDiscord } from './rules.ts'

const MAX_BODY = 64 * 1024

/** The body, or null when it is larger than anything Discord sends: this address is open to the internet. */
async function smallBody(request: Request): Promise<Uint8Array | null> {
  const parts: Uint8Array[] = []
  let size = 0
  for await (const part of request.body ?? []) {
    if ((size += part.length) > MAX_BODY) return null
    parts.push(part)
  }
  return Buffer.concat(parts)
}

const say = (content: string) => Response.json({ type: 4, data: { content, flags: 64 } }) // 64: only the person who clicked sees it

export async function interaction(request: Request): Promise<Response> {
  const raw = await smallBody(request)
  if (!raw) return new Response('Too large', { status: 413 })
  if (!signedByDiscord(raw, request.headers.get('x-signature-ed25519'), request.headers.get('x-signature-timestamp'), env.DISCORD_PUBLIC_KEY)) {
    return new Response('Bad signature', { status: 401 })
  }
  const event = JSON.parse(Buffer.from(raw).toString('utf8')) as Interaction
  if (event.type === 1) return Response.json({ type: 1 }) // Discord checking the address
  const click = clickOf(event, env.DISCORD_ADMIN_ID)
  if (!click) return say('I do not know that button.')
  if (click === 'refused') return say('Only the Admin can decide this.')

  const ask = getAsk(click.askId)
  if (!ask || !claimAsk(click.askId, click.go ? 'approved' : 'cancelled')) return say('This was decided already, solved, or is more than a day old. Nothing was deleted.')
  if (click.go) {
    // Discord wants an answer within 3 seconds; how it went is posted in the thread
    void performAsk(ask).then((outcome) => { enqueue(ask.problem_id, outcome); return flushOutbox() }).catch((error) => console.error(`[discord] ${error.message}`))
  }
  return Response.json({ type: 7, data: { content: `${ask.text}\n**${click.go ? 'You said go ahead.' : 'Cancelled: nothing was deleted.'}**`, components: [], allowed_mentions: { parse: [] } } })
}
