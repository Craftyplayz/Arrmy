import { env } from '../env.ts'
import { http } from './http.ts'

/** What the filer writes as the book's metadata.json, which Audiobookshelf reads. */
export type BookMetadata = { title: string; authors?: string[]; narrators?: string[]; series?: string[]; publishedYear?: string }

/** Hard-links finished files of torrents/books into a new folder of the audiobook library: all the filer can do (scripts/filer). */
export const fileInLibrary = async (folder: string[], files: { from: string; as: string }[], metadata: BookMetadata): Promise<void> => {
  await http('filer', `${env.FILER_URL}/file`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ folder, files, metadata }) }, 60_000)
}
export const filerUp = (timeout?: number) => http('filer', `${env.FILER_URL}/health`, {}, timeout)
