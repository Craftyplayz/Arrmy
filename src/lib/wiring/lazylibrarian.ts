import { libgenProvider, llSettings } from '../../../scripts/lazylibrarian.mjs'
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
  const libgen = libgenProvider(env.SESSION_SECRET), now = (await ll.directProviders()).find((p) => p.NAME === libgen.NAME)
  // it lists a switch as true or 1 when on, and '' or false when off
  const on = (value: unknown) => ['1', 'true'].includes(String(value).toLowerCase())
  if (!now || Object.entries(libgen).some(([k, v]) => (k === 'ENABLED' ? !on(now[k]) : String(now[k]) !== v))) await ll.changeProvider(libgen)
}
