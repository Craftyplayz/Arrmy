import { llSettings } from '../../../scripts/lazylibrarian.mjs'
import { lazylibrarian as ll } from '../apps/lazylibrarian.ts'
import { env } from '../env.ts'

// readCFG answers '' for a switch that is off
const same = (current: string, wanted: string) => current === wanted || (current === '' && wanted === '0')

/** Keeps what init wrote into config.ini. The login and API key can only be set in that file. */
export async function lazylibrarian(): Promise<void> {
  if (!env.QBIT_PASSWORD || !env.SESSION_SECRET) throw new Error('QBIT_PASSWORD and SESSION_SECRET are not set')
  for (const [group, settings] of Object.entries(llSettings(env.QBIT_PASSWORD, env.SESSION_SECRET))) {
    for (const [name, value] of Object.entries(settings as Record<string, string>)) {
      if (!same(await ll.readCFG(group, name), value)) await ll.writeCFG(group, name, value)
    }
  }
}
