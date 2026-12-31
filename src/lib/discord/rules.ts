import { createPublicKey, verify } from 'node:crypto'

const MAX_AGE = 5 * 60 // seconds
const SPKI = Buffer.from('302a300506032b6570032100', 'hex') // what turns a raw Ed25519 key into the format Node reads

/** Whether Discord signed exactly these bytes, just now. */
export function signedByDiscord(body: Uint8Array, signature: string | null, timestamp: string | null, publicKey: string | undefined, now = Date.now()): boolean {
  if (!/^[0-9a-f]{64}$/i.test(publicKey ?? '') || !/^[0-9a-f]{128}$/i.test(signature ?? '') || !/^\d{1,12}$/.test(timestamp ?? '')) return false
  if (Math.abs(now / 1000 - Number(timestamp)) > MAX_AGE) return false
  const key = createPublicKey({ key: Buffer.concat([SPKI, Buffer.from(publicKey!, 'hex')]), format: 'der', type: 'spki' })
  return verify(null, Buffer.concat([Buffer.from(timestamp!), body]), key, Buffer.from(signature!, 'hex'))
}

export const buttons = (askId: number) => [
  { type: 1, components: [
    { type: 2, style: 4, label: 'Go ahead', custom_id: `go:${askId}` },
    { type: 2, style: 2, label: 'Cancel', custom_id: `no:${askId}` },
  ] },
]

export type Interaction = { type: number; data?: { custom_id?: string }; member?: { user?: { id?: string } }; user?: { id?: string } }

/** What a click means. Only the Admin's counts, whoever else can see the button. */
export function clickOf(i: Interaction, adminId: string | undefined): { go: boolean; askId: number } | 'refused' | null {
  if (i.type !== 3) return null
  const [, verb, id] = /^(go|no):(\d{1,9})$/.exec(i.data?.custom_id ?? '') ?? []
  if (!verb) return null
  const who = i.member?.user?.id ?? i.user?.id
  return adminId && who === adminId ? { go: verb === 'go', askId: Number(id) } : 'refused'
}

export type Message = { id: string; content: string; author: { id: string }; attachments?: unknown[] }

/** The Admin's own messages, oldest first, and the newest id seen. Nobody else's words are kept. */
export function adminMessages(found: Message[], adminId: string | undefined, cursor: string): { messages: Message[]; cursor: string } {
  const sorted = found.toSorted((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1))
  return { messages: sorted.filter((m) => !!adminId && m.author.id === adminId), cursor: sorted.at(-1)?.id ?? cursor }
}
