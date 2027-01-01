// The Reading Nook: what the Admin's Kindle has read. Read only, from its public port, which leaves out hidden books.
import { env } from '../env.ts'
import { body, http } from './http.ts'

export type NookBook = { id: string; title: string; author: string | null; seconds?: number; progress?: number; last?: number | null; left?: number | null }
export type NookSummary = {
  current: NookBook | null; last: number | null; streak: number; days: Record<string, number>; books: NookBook[]
  year: { year: number; seconds: number; words: number; pages: number; finished: number; streak: number }
}

export const nookSummary = async (days: number, year: number, timeout = 5000) =>
  body<NookSummary>(await http('reading nook', `${env.READING_NOOK_URL}/api/summary?days=${days}&year=${year}`, {}, timeout))

export const nookCover = (id: string) => http('reading nook', `${env.READING_NOOK_URL}/cover/${id}`, {}, 10_000)
