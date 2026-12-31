import { closeSolved, flushOutbox, readReplies } from '../discord/threads.ts'
import { env } from '../env.ts'
import { MIN_TOKEN } from './api.ts'
import { review } from './run.ts'
import { look } from './watch.ts'

const shared = globalThis as { arrmyDoctarrStarted?: boolean }

/** A redeploy takes the whole stack down for minutes: nothing is judged until it had time to come up. */
const GRACE = 5 * 60_000

/** One after the other, whatever the others did; each failure is said once until it changes. */
export async function tick(said = new Map<string, string>()) {
  for (const [name, step] of Object.entries({ review, closeSolved, readReplies, flushOutbox })) {
    try {
      await step()
      said.delete(name)
    } catch (error) {
      const message = (error as Error).message
      if (said.get(name) !== message) console.error(`[doctarr] ${name}: ${message}`)
      said.set(name, message)
    }
  }
}

/** The Problems to give the Doctarr, and its Discord threads. */
export function startDoctarrSide(): void {
  if (shared.arrmyDoctarrStarted) return
  shared.arrmyDoctarrStarted = true
  const token = env.DOCTARR_TOKEN?.length ?? 0
  if (token < MIN_TOKEN) console.error(`[doctarr] DOCTARR_TOKEN is ${token ? `shorter than ${MIN_TOKEN} characters` : 'not set'}: the Doctarr is refused, so every Problem goes to the Admin.`)
  const every = (ms: number, first: number, work: () => Promise<unknown>) => {
    const again = async () => {
      await work().catch((error) => console.error(`[doctarr] ${error.message}`))
      setTimeout(again, ms).unref()
    }
    setTimeout(again, first).unref()
  }
  const said = new Map<string, string>()
  every(20_000, 20_000, () => tick(said))
  every(60_000, GRACE, look)
}
