import { env } from '../env.ts'
import { http, HttpError } from './http.ts'

/**
 * One API command; returns the answer as sent. Everything is POSTed, so keys and passwords never appear in a URL.
 * LazyLibrarian reports failures with a 200; they are thrown as HttpErrors all the same: it answered, and refused.
 */
export async function ll(cmd: string, params: Record<string, string> = {}, timeout?: number): Promise<string> {
  const form = new URLSearchParams({ ...params, cmd, apikey: env.LAZYLIBRARIAN_API_KEY ?? '' })
  const text = await (await http('lazylibrarian', `${env.LAZYLIBRARIAN_URL}/api`, { method: 'POST', body: form }, timeout)).text()
  let failed: { Success?: boolean; Error?: { Message?: string } } | undefined
  try {
    failed = JSON.parse(text)
  } catch {} // plain words, like "OK"
  if (failed?.Success === false) throw new HttpError(`lazylibrarian ${cmd}: ${failed.Error?.Message ?? 'failed'}`, 200)
  return text
}

/** A command that answers OK, or says in words why not. */
async function done(cmd: string, params: Record<string, string> = {}, timeout?: number): Promise<void> {
  const answer = await ll(cmd, params, timeout)
  // addBook with wait answers true, or nothing
  if (!['OK', 'true', 'null', ''].includes(answer)) throw new HttpError(`lazylibrarian ${cmd}: ${answer.slice(0, 300)}`, 200)
}

async function rows(cmd: string): Promise<Record<string, unknown>[]> {
  const answer = await ll(cmd, {}, 60_000)
  try {
    const list = JSON.parse(answer)
    if (Array.isArray(list)) return list
  } catch {}
  throw new HttpError(`lazylibrarian ${cmd}: ${answer.slice(0, 300)}`, 200)
}

export type BookType = 'eBook' | 'AudioBook'

export const lazylibrarian = {
  version: async (timeout?: number): Promise<string | null> => JSON.parse(await ll('getVersion', {}, timeout)).current_version || null,
  /** An OpenLibrary work id. Waits while LazyLibrarian looks the book up. */
  addBook: (id: string) => done('addBook', { id, wait: '1' }, 120_000),
  queueBook: (id: string, type: BookType) => done('queueBook', { id, type }),
  /** Marks it Skipped. Deletes nothing, and a download that runs goes on. */
  unqueueBook: (id: string, type: BookType) => done('unqueueBook', { id, type }),
  /** Waits until every source was asked and a release, if there is one, was sent to the download client. It never says what it turned down. */
  searchBook: (id: string, type: BookType) => done('searchBook', { id, type, wait: '1' }, 280_000),
  forceBookSearch: (type: BookType) => done('forceBookSearch', { type }),
  forceProcess: () => done('forceProcess', {}, 120_000),
  /**
   * Files what lies directly in a folder as this book, over any book of the same author and title. The files stay where they
   * are (destination_copy). false: it would not, and only its own log says why; it may have renamed the folder to <dir>.fail.
   */
  importBook: async (id: string, type: BookType, dir: string): Promise<boolean> => {
    const answer = (await ll('importBook', { id, dir, library: type === 'AudioBook' ? 'Audio' : 'eBook' }, 280_000)).trim().toLowerCase()
    if (!['true', 'false', 'null', ''].includes(answer)) throw new HttpError(`lazylibrarian importBook: ${answer.slice(0, 300)}`, 200)
    return answer === 'true'
  },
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
  /** LibGen (GEN_n), Z-Library and the like; their settings are not reached with readCFG or writeCFG. */
  directProviders: async () => JSON.parse(await ll('listDirectProviders')) as Record<string, unknown>[],
  changeProvider: (settings: Record<string, string>) => ll('changeProvider', settings),
  loadCFG: () => done('loadCFG'),
}
