import { env } from '../env.ts'
import { http } from './http.ts'

/**
 * One API command; returns the answer as sent. Everything is POSTed, so keys and passwords never appear in a URL.
 * LazyLibrarian reports failures with a 200.
 */
export async function ll(cmd: string, params: Record<string, string> = {}, timeout?: number): Promise<string> {
  const form = new URLSearchParams({ ...params, cmd, apikey: env.LAZYLIBRARIAN_API_KEY ?? '' })
  const text = await (await http('lazylibrarian', `${env.LAZYLIBRARIAN_URL}/api`, { method: 'POST', body: form }, timeout)).text()
  let failed: { Success?: boolean; Error?: { Message?: string } } | undefined
  try {
    failed = JSON.parse(text)
  } catch {} // plain words, like "OK"
  if (failed?.Success === false) throw new Error(`lazylibrarian ${cmd}: ${failed.Error?.Message ?? 'failed'}`)
  return text
}

/** A command that answers OK, or says in words why not. */
async function done(cmd: string, params: Record<string, string> = {}, timeout?: number): Promise<void> {
  const answer = await ll(cmd, params, timeout)
  // addBook with wait answers true, or nothing
  if (!['OK', 'true', 'null', ''].includes(answer)) throw new Error(`lazylibrarian ${cmd}: ${answer.slice(0, 300)}`)
}

async function rows(cmd: string): Promise<Record<string, unknown>[]> {
  const answer = await ll(cmd, {}, 60_000)
  try {
    const list = JSON.parse(answer)
    if (Array.isArray(list)) return list
  } catch {}
  throw new Error(`lazylibrarian ${cmd}: ${answer.slice(0, 300)}`)
}

export type BookType = 'eBook' | 'AudioBook'

export const lazylibrarian = {
  version: async (timeout?: number): Promise<string | null> => JSON.parse(await ll('getVersion', {}, timeout)).current_version || null,
  /** An OpenLibrary work id. Waits while LazyLibrarian looks the book up. */
  addBook: (id: string) => done('addBook', { id, wait: '1' }, 120_000),
  queueBook: (id: string, type: BookType) => done('queueBook', { id, type }),
  searchBook: (id: string, type: BookType) => done('searchBook', { id, type }),
  forceBookSearch: (type: BookType) => done('forceBookSearch', { type }),
  forceProcess: () => done('forceProcess', {}, 120_000),
  getAllBooks: () => rows('getAllBooks'),
  getWanted: () => rows('getWanted'),
  getSnatched: () => rows('getSnatched'),
  getHistory: () => rows('getHistory'),
  /** The value as LazyLibrarian holds it: a switch that is off reads as ''. */
  readCFG: async (group: string, name: string) => {
    const answer = await ll('readCFG', { group, name: name.toUpperCase() })
    if (!answer.startsWith('[') || !answer.endsWith(']')) throw new Error(`lazylibrarian readCFG ${name}: ${answer.slice(0, 300)}`)
    return answer.slice(1, -1)
  },
  writeCFG: (group: string, name: string, value: string) => done('writeCFG', { group, name: name.toUpperCase(), value }),
  loadCFG: () => done('loadCFG'),
}
