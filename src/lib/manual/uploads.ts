// The holding folder: <uploads>/<request id>/<upload id>/<name>, with .part behind the name until the whole file is there.
// It is the only place on the media drive Arrmy writes to or deletes from, and every path in it is made here, from our own numbers.
import { readdir, rename, rmdir, stat, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { db } from '../db.ts'
import { env } from '../env.ts'

export type Upload = { id: number; request_id: number; name: string; size: number; book_id: number | null; started_at: number }

export const uploadOf = (requestId: number) => db().prepare('SELECT * FROM uploads WHERE request_id = ?').get(requestId) as Upload | undefined
export const forgetUpload = (id: number) => db().prepare('DELETE FROM uploads WHERE id = ?').run(id)
export const dirOf = (u: Upload) => join(env.UPLOADS_DIR, String(u.request_id), String(u.id))
export const partOf = (u: Upload) => join(dirOf(u), `${u.name}.part`)

const unless = (...codes: string[]) => (error: NodeJS.ErrnoException) => { if (!codes.includes(error.code!)) throw error }
export const sizeOf = (path: string) => stat(path).then((s) => s.size, (error) => { unless('ENOENT')(error); return null })

async function removeEmpty(dir: string) {
  for (const path of [dir, dirname(dir)]) await rmdir(path).catch(unless('ENOENT', 'ENOTEMPTY', 'EEXIST', 'EPERM'))
}

/** Deletes one upload's own file, and its folders once they are empty. */
export async function clearUpload(dir: string, name: string): Promise<void> {
  await unlink(join(dir, name)).catch(unless('ENOENT'))
  await removeEmpty(dir)
}

/** LazyLibrarian renames a folder it refuses; the Problem names the first one. */
export async function putBack(dir: string): Promise<void> {
  if (await sizeOf(dir) === null) await rename(`${dir}.fail`, dir).catch(unless('ENOENT'))
}

const DAY = 24 * 3_600_000

/** Forgets uploads nobody went on with for a day. Only .part files go: a whole file is never deleted here. */
export async function sweepUploads(): Promise<void> {
  const list = async (path: string) => (await readdir(path, { withFileTypes: true }).catch((error) => { unless('ENOENT')(error); return [] }))
  const folders = async (path: string) => (await list(path)).filter((e) => e.isDirectory() && /^\d+$/.test(e.name)).map((e) => join(path, e.name))
  for (const request of await folders(env.UPLOADS_DIR)) {
    for (const dir of await folders(request)) {
      for (const { name } of (await list(dir)).filter((e) => e.isFile() && e.name.endsWith('.part'))) {
        const age = Date.now() - (await stat(join(dir, name))).mtimeMs
        if (age > DAY) await clearUpload(dir, name)
      }
    }
  }
  for (const u of db().prepare('SELECT * FROM uploads WHERE started_at < ?').all(Date.now() - DAY) as Upload[]) {
    if (await sizeOf(partOf(u)) === null && await sizeOf(join(dirOf(u), u.name)) === null) forgetUpload(u.id)
  }
}
