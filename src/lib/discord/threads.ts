// One thread per Problem the Doctarr gave up on. What is to be posted waits in a table, so nothing is lost or posted twice
// when Discord or Arrmy is down for a moment.
import { HttpError } from '../apps/http.ts'
import { db } from '../db.ts'
import { cancelAsks, transaction } from '../doctarr/store.ts'
import { env } from '../env.ts'
import { problemById } from '../problems.ts'
import { discord, discordReady, makeThread, post } from './rest.ts'
import { adminMessages, buttons, type Message } from './rules.ts'

/** The Admin often writes in several messages: this long after the last one, they go together. */
export const QUIET = 20_000

type Thread = { problem_id: number; thread_id: string; cursor: string; closed: number }
const threads = (closed: 0 | 1 = 0) => db().prepare('SELECT * FROM discord_threads WHERE closed = ?').all(closed) as Thread[]
const threadOf = (problemId: number) => db().prepare('SELECT * FROM discord_threads WHERE problem_id = ?').get(problemId) as Thread | undefined
const close = (problemId: number) => db().prepare('UPDATE discord_threads SET closed = 1 WHERE problem_id = ?').run(problemId)

export const enqueue = (problemId: number, content: string, askId?: number) =>
  db().prepare('INSERT INTO discord_outbox (problem_id, content, ask_id) VALUES (?, ?, ?)').run(problemId, content, askId ?? null)

export async function flushOutbox() {
  if (!discordReady()) return
  const waiting = db().prepare('SELECT * FROM discord_outbox ORDER BY id').all() as { id: number; problem_id: number; content: string; ask_id: number | null }[]
  const done = (id: number) => db().prepare('DELETE FROM discord_outbox WHERE id = ?').run(id)
  for (const message of waiting) {
    let thread = threadOf(message.problem_id)
    if (!thread) {
      const problem = problemById(message.problem_id)
      const id = await makeThread(problem?.summary.replace(/\s+/g, ' ') || `Problem ${message.problem_id}`)
      db().prepare('INSERT INTO discord_threads (problem_id, thread_id, cursor) VALUES (?, ?, ?)').run(message.problem_id, id, id)
      thread = threadOf(message.problem_id)!
    }
    try {
      await post(thread.thread_id, message.content, message.ask_id === null ? undefined : buttons(message.ask_id))
    } catch (error) {
      // 404: the Admin deleted the thread. 400: Discord will never take this message. Anything else is tried again.
      if (!(error instanceof HttpError) || ![400, 404].includes(error.status)) throw error
      console.error(`[discord] dropped a message: ${error.message}`)
      if (error.status === 404) close(message.problem_id)
    }
    done(message.id)
  }
}

/** Reads the threads that wait for the Admin. */
export async function readReplies() {
  if (!discordReady()) return
  for (const thread of threads()) {
    let found: Message[]
    try {
      found = await discord<Message[]>('GET', `/channels/${thread.thread_id}/messages?after=${thread.cursor}&limit=100`)
    } catch (error) {
      if (!(error instanceof HttpError) || error.status !== 404) throw error
      close(thread.problem_id)
      continue
    }
    if (!found.length) continue
    const { messages, cursor } = adminMessages(found, env.DISCORD_ADMIN_ID, thread.cursor)
    transaction(() => {
      for (const m of messages) {
        if (m.content.trim()) db().prepare('INSERT OR IGNORE INTO discord_replies (message_id, problem_id, at, text) VALUES (?, ?, ?, ?)').run(m.id, thread.problem_id, Date.now(), m.content)
        else enqueue(thread.problem_id, 'I cannot see any text in that message. If you wrote some, switch on Message Content Intent for the bot (Discord Developer Portal, Bot).')
      }
      db().prepare('UPDATE discord_threads SET cursor = ? WHERE problem_id = ?').run(cursor, thread.problem_id)
    })
  }
}

type Reply = { message_id: string; at: number; text: string }

/** What the Admin wrote and nobody answered, once they have been quiet for a moment. */
export function repliesDue(problemId: number, now = Date.now()): Reply[] {
  const waiting = db().prepare('SELECT message_id, at, text FROM discord_replies WHERE problem_id = ? AND run_id IS NULL ORDER BY at, CAST(message_id AS INTEGER)').all(problemId) as Reply[]
  return waiting.length && now - waiting.at(-1)!.at >= QUIET ? waiting : []
}
export function answered(replies: Reply[], runId: number) {
  for (const r of replies) db().prepare('UPDATE discord_replies SET run_id = ? WHERE message_id = ?').run(runId, r.message_id)
}

/** A solved Problem gets one last line, and its thread is not read any more. */
export function closeSolved() {
  // this runs every 20 seconds, and usually there is nothing: no need to read every Problem or take the write lock
  if (!db().prepare('SELECT 1 FROM discord_threads WHERE closed = 0 UNION ALL SELECT 1 FROM discord_outbox LIMIT 1').get()) return
  const how = new Map((db().prepare(`SELECT id, resolution FROM problems WHERE status = 'resolved'
    AND id IN (SELECT problem_id FROM discord_threads WHERE closed = 0 UNION SELECT problem_id FROM discord_outbox)`).all() as { id: number; resolution: string | null }[])
    .map((p) => [p.id, p.resolution]))
  transaction(() => {
    for (const { problem_id } of threads()) {
      if (!how.has(problem_id)) continue
      cancelAsks(problem_id)
      db().prepare('DELETE FROM discord_outbox WHERE problem_id = ? AND ask_id IS NOT NULL').run(problem_id)
      enqueue(problem_id, `Solved: ${how.get(problem_id) ?? 'it works again'}`)
      close(problem_id)
    }
    // solved before its thread was even opened: the Admin need not hear of it
    for (const { problem_id } of db().prepare('SELECT DISTINCT problem_id FROM discord_outbox').all() as { problem_id: number }[]) {
      if (how.has(problem_id) && !threadOf(problem_id)) db().prepare('DELETE FROM discord_outbox WHERE problem_id = ?').run(problem_id)
    }
  })
}
