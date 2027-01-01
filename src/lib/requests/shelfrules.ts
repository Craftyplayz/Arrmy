// What of a missing cover or missing chapters Arrmy may propose for an audiobook. Pure; shelf.ts does the reading and writing.
export type Chapter = { id: number; start: number; end: number; title: string }

/** Of Audiobookshelf's item. chapters: how many; one without audio has no duration and can have none. */
export const lacks = (item: { coverPath?: string | null; chapters?: number; duration?: number }) =>
  ({ cover: !item.coverPath, chapters: item.chapters === 0 && (item.duration ?? 0) > 0 })

/** Seconds the looked-up runtime may differ from the file's. Audible's spoken intro and outro are about 6 of them. */
export const tolerance = (duration: number) => Math.min(15, duration * 0.01)
const GAP = 1

/**
 * The chapters to set, from Audnexus's answer as Audiobookshelf passes it on, or null when they are not surely of this
 * file: another runtime (an abridgement, another narrator, a part of the book), or a list with holes. The last chapter
 * ends where the file does.
 */
export function chaptersFor(found: unknown, duration: number): Chapter[] | null {
  const { runtimeLengthMs, chapters } = (found ?? {}) as { runtimeLengthMs?: unknown; chapters?: unknown }
  if (!(duration > 0) || typeof runtimeLengthMs !== 'number' || !(Math.abs(runtimeLengthMs / 1000 - duration) <= tolerance(duration))) return null
  if (!Array.isArray(chapters) || !chapters.length || chapters.length > 2000) return null
  const out: Chapter[] = []
  for (const [id, c] of (chapters as { startOffsetMs?: unknown; lengthMs?: unknown; title?: unknown }[]).entries()) {
    if (typeof c?.startOffsetMs !== 'number' || typeof c.lengthMs !== 'number' || typeof c.title !== 'string' || !c.title) return null
    const start = c.startOffsetMs / 1000
    if (start < 0 || start <= (out.at(-1)?.start ?? -1)) return null
    if (!(Math.abs(start - (out.at(-1)?.end ?? 0)) <= GAP)) return null
    out.push({ id, start, end: (c.startOffsetMs + c.lengthMs) / 1000, title: c.title.slice(0, 200) })
  }
  const last = out.at(-1)!
  if (!(Math.abs(last.end - duration) <= tolerance(duration))) return null
  last.end = duration
  return out.every((c) => c.start < c.end) ? out : null
}
