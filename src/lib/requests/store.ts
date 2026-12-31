// Requests, their downloads and their Request Log in SQLite, and the little that is shared in memory.
import type { SQLInputValue } from 'node:sqlite'
import { db } from '../db.ts'
import type { DownloadFacts, LogStep, MediaType, Phase, RequestFacts } from './rules.ts'

export type RequestDbRow = RequestFacts & {
  id: number; media_type: MediaType; external_id: number; title: string; year: number | null; poster: string | null
  seasons: string | null; requested_by: string; requested_at: number; asked_at: number; app_id: number | null; phase: Phase
  plex_tries: number; plex_tried_at: number | null; removing: number
}
export type Download = DownloadFacts & {
  id: number; request_id: number; hash: string | null; guid: string | null; title: string; indexer: string | null
  quality: string | null; items: string; seen_at: number | null; absent_since: number | null; bytes: number
  best_seeders: number; best_peers: number; import_tries: number; import_tried_at: number | null; removing_at: number | null
  forced: number; blocklisted: number; reason: string | null; ended_at: number | null
}

export const requestRow = (id: number) => db().prepare('SELECT * FROM requests WHERE id = ?').get(id) as RequestDbRow | undefined
export const downloadsOf = (requestId: number) => db().prepare('SELECT * FROM downloads WHERE request_id = ? ORDER BY id').all(requestId) as Download[]
export const seasonsOf = (r: RequestDbRow): number[] | null => r.seasons && JSON.parse(r.seasons)
export const itemsOf = (d: Download): number[] => JSON.parse(d.items)
export const isLive = (d: Download) => ['grabbing', 'active', 'removing'].includes(d.state)

/** Column names come from our own code only. */
const update = (table: string) => (id: number, values: Record<string, SQLInputValue>): void => {
  const keys = Object.keys(values)
  db().prepare(`UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(values), id)
}
export const updateRequest = update('requests')
export const updateDownload = update('downloads')

// --- The Request Log. A Requester sees labels, so no release names, indexers or errors in them.

type Detail = Record<string, unknown>

export function openStep(requestId: number, kind: string, label: string, detail: Detail = {}, downloadId?: number, at = Date.now()): number {
  return Number(db().prepare('INSERT INTO request_steps (request_id, download_id, kind, label, started_at, detail) VALUES (?, ?, ?, ?, ?, ?)')
    .run(requestId, downloadId ?? null, kind, label, at, JSON.stringify(detail)).lastInsertRowid)
}

/** Adds to a step's detail; ended closes it. */
export function patchStep(id: number, detail: Detail, ended?: number): void {
  const row = db().prepare('SELECT detail FROM request_steps WHERE id = ?').get(id)
  if (!row) return // its Request was removed meanwhile
  db().prepare('UPDATE request_steps SET detail = ?, ended_at = ifnull(ended_at, ?) WHERE id = ?')
    .run(JSON.stringify({ ...JSON.parse(row.detail as string), ...detail }), ended ?? null, id)
}

export function logMoment(requestId: number, kind: string, label: string, detail: Detail = {}, startedAt = Date.now()): void {
  patchStep(openStep(requestId, kind, label, detail, undefined, startedAt), {}, Date.now())
}

export const openStepOf = (requestId: number, kind: string, downloadId: number | null = null) =>
  db().prepare('SELECT id FROM request_steps WHERE request_id = ? AND kind = ? AND download_id IS ? AND ended_at IS NULL')
    .get(requestId, kind, downloadId)?.id as number | undefined

export function closeStep(requestId: number, kind: string, detail: Detail = {}, downloadId: number | null = null, at = Date.now()): void {
  const id = openStepOf(requestId, kind, downloadId)
  if (id) patchStep(id, detail, at)
}

export function allSteps(requestId: number): LogStep[] {
  const samples = db().prepare('SELECT at, speed, seeders, peers FROM download_samples WHERE download_id = ? ORDER BY at')
  return db().prepare('SELECT * FROM request_steps WHERE request_id = ? ORDER BY started_at, id').all(requestId).map((s: any) => ({
    id: s.id, kind: s.kind, label: s.label,
    startedAt: new Date(s.started_at).toISOString(),
    endedAt: s.ended_at && new Date(s.ended_at).toISOString(),
    durationMs: s.ended_at && s.ended_at - s.started_at,
    detail: { ...JSON.parse(s.detail), ...(s.kind === 'download' && { samples: samples.all(s.download_id) }) },
  }))
}

// --- Shared in memory. On globalThis because Next bundles the loop and the pages apart. Losing it loses nothing.

type Shared = { started: boolean; reconcileAt: number; searching: boolean; locks: Map<number, Promise<void>>; complaints: Map<string, string> }
const globals = globalThis as { arrmyRequests?: Shared }
export const shared = (): Shared =>
  (globals.arrmyRequests ??= { started: false, reconcileAt: 0, searching: false, locks: new Map(), complaints: new Map() })

/** One at a time per Request: everything that grabs, removes or reads the app to decide on it. */
export async function lock<T>(requestId: number, work: () => Promise<T>): Promise<T> {
  const { locks } = shared()
  const result = (locks.get(requestId) ?? Promise.resolve()).then(work)
  const settled = result.then(() => {}, () => {})
  locks.set(requestId, settled)
  try {
    return await result
  } finally {
    if (locks.get(requestId) === settled) locks.delete(requestId)
  }
}
export const isLocked = (requestId: number) => shared().locks.has(requestId)

/** Runs work; an error is said once per change and swallowed: the loop simply comes back later. */
export async function attempt(what: string, work: () => Promise<unknown>): Promise<void> {
  const { complaints } = shared()
  try {
    await work()
    complaints.delete(what)
  } catch (error) {
    const message = (error as Error).message
    if (complaints.get(what) !== message) console.error(`[requests] ${what}: ${message}`)
    complaints.set(what, message)
  }
}
