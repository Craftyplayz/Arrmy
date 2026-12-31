import { env } from '../env.ts'
import { http } from './http.ts'

/** Hard-links finished files of torrents/books into a new folder of the audiobook library: all the filer can do (scripts/filer). */
export const fileInLibrary = async (folder: string[], files: { from: string; as: string }[]): Promise<void> => {
  await http('filer', `${env.FILER_URL}/file`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ folder, files }) }, 60_000)
}
export const filerUp = (timeout?: number) => http('filer', `${env.FILER_URL}/health`, {}, timeout)
