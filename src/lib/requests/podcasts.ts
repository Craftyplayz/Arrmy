// Podcast Requests: Arrmy subscribes Audiobookshelf once, and Audiobookshelf downloads the episodes by itself.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import {
  createPodcast, downloadFirstEpisodes, type FoundPodcast, podcastLibrary, readFeed, searchPodcasts, type ShelfPodcast, shelfPodcasts,
} from '../apps/abs-podcasts.ts'
import { HttpError } from '../apps/http.ts'
import { db } from '../db.ts'
import { openProblem, resolveProblemsOf } from '../problems.ts'
import { CHECK_SCHEDULE, EPISODES_WAIT, FIRST_EPISODES, folderName, publicFeed, sameAs, sameFolder } from './podcastrules.ts'
import { backoff, ERROR_BACKOFF } from './rules.ts'
import { attempt, counts, lock, logMoment, type RequestDbRow, requestRow, updateRequest } from './store.ts'

export const podcastOf = (r: RequestDbRow): FoundPodcast => JSON.parse(r.podcast!)

/** Audiobookshelf's /podcasts as Arrmy sees it, read-only; replaced in tests. It shows folders that have no library item. */
export const disk = { has: (folder: string) => existsSync(join('/data/media/podcasts', folder)) }

/** The plain folder name, or with the iTunes id when that is taken; undefined when both are. Audiobookshelf would reuse a folder. */
function freeFolder(p: FoundPodcast, have: ShelfPodcast[]): string | undefined {
  const name = folderName(p.title)
  return [name, `${name} [${p.itunesId}]`].find((folder) => !disk.has(folder) && !have.some((h) => sameFolder(h.folder, folder)))
}

/** The search's results, each with whether Audiobookshelf has it already. */
export async function findPodcasts(term: string): Promise<(FoundPodcast & { owned: boolean })[]> {
  const shelf = shelfPodcasts() // asked together with the search
  shelf.catch(() => {})
  const found = await searchPodcasts(term)
  if (!found.length) return [] // as before, whatever the shelf says
  const have = await shelf
  return found.map((p) => ({ ...p, owned: !!sameAs(p, have) }))
}

/** Why Arrmy will not add this podcast, or null. */
function refusal(p: FoundPodcast, have: ShelfPodcast[], requestId?: number): string | null {
  const folder = folderName(p.title)
  if (!folder) return 'This podcast has a title that cannot be used as a folder name.'
  if (sameAs(p, have)) return 'Audiobookshelf already has a podcast of that name.'
  const others = db().prepare("SELECT podcast FROM requests WHERE media_type = 'podcast' AND id <> ?").all(requestId ?? 0) as RequestDbRow[]
  if (others.some((r) => sameFolder(folderName(podcastOf(r).title), folder))) {
    return `There is already a Request for a podcast named "${folder}".`
  }
  return null
}

/** The podcast as the search has it now, so the feed never comes from a browser. Throws in plain words. */
export async function checkPodcast(term: string, itunesId: number): Promise<FoundPodcast> {
  let found: FoundPodcast | undefined, have: ShelfPodcast[]
  try {
    const [results, shelf] = await Promise.all([searchPodcasts(term), shelfPodcasts()])
    found = results.find((p) => p.itunesId === itunesId)
    have = shelf
  } catch (error) {
    console.error(`[requests] ${(error as Error).message}`)
    throw new Error('Podcasts cannot be requested right now. Try again in a few minutes.')
  }
  if (!found) throw new Error('That podcast is not in the search results any more. Search again.')
  const why = refusal(found, have)
  if (why) throw new Error(why)
  return found
}

function subscribed(r: RequestDbRow, detail: Record<string, unknown> = {}): void {
  updateRequest(r.id, { added: 1, searched_at: Date.now(), failed_searches: 0 })
  logMoment(r.id, 'subscribed', 'Subscribed in Audiobookshelf', detail, r.asked_at)
  resolveProblemsOf(r.id, 'Audiobookshelf has it now', { kind: 'podcast-not-added' })
}

async function subscribe(r: RequestDbRow, have: ShelfPodcast[]): Promise<void> {
  const p = podcastOf(r), match = sameAs(p, have)
  // added by hand meanwhile, or by a try that got no answer: nothing of it is touched
  if (match && !match.byName) return subscribed(r, { note: 'Audiobookshelf had it already' })
  const why = refusal(p, have, r.id)
  if (why) throw new Error(why)
  if (!publicFeed(p.feedUrl)) throw new Error('The feed address of this podcast is not a public web address, so Arrmy will not use it.')
  const folder = freeFolder(p, have)
  if (!folder) throw new Error('The folders Arrmy would use for this podcast are taken already.')
  const { libraryId, folderId } = await podcastLibrary()
  const { metadata, episodes } = await readFeed(p.feedUrl)
  const id = await createPodcast({
    libraryId, folderId, path: `/podcasts/${folder}`,
    media: {
      metadata: {
        title: p.title, author: p.artist ?? metadata.author, description: metadata.description, releaseDate: p.releaseDate, genres: p.genres, feedUrl: p.feedUrl,
        imageUrl: p.cover ?? metadata.image, itunesPageUrl: p.pageUrl, itunesId: String(p.itunesId), itunesArtistId: p.artistId, language: metadata.language,
        explicit: p.explicit, type: metadata.type,
      },
      autoDownloadEpisodes: true, autoDownloadSchedule: CHECK_SCHEDULE,
    },
  })
  subscribed(r)
  // once only: if this fails, the nightly check still brings new episodes, and the Problem says none arrived
  await attempt(`first episodes of request ${r.id}`, () =>
    downloadFirstEpisodes(id, episodes.toSorted((a, b) => (b.publishedAt ?? 0) - (a.publishedAt ?? 0)).slice(0, FIRST_EPISODES)))
}

function arrived(r: RequestDbRow, episodes: number): void {
  const now = Date.now()
  updateRequest(r.id, { available_at: now })
  logMoment(r.id, 'episodes', 'First episodes downloaded', { files: episodes }, r.searched_at ?? r.asked_at)
  logMoment(r.id, 'available', 'Ready to listen', { totalMs: now - r.asked_at }, r.asked_at)
  resolveProblemsOf(r.id, 'It became Available')
}

/** Everything but an Audiobookshelf that did not answer, which is waited for: its own refusals and Arrmy's count. */
const failed = (error: unknown) => counts(error) || (!(error instanceof HttpError) && !/^audiobookshelf /.test((error as Error).message))

async function step(id: number, shelf: () => Promise<ShelfPodcast[]>): Promise<void> {
  const r = requestRow(id)
  if (!r || r.removing || r.available_at !== null) return
  // after a failure, wait before the next try
  const waiting = !r.added && r.failed_searches > 0 && Date.now() - r.searched_at! < backoff(ERROR_BACKOFF, r.failed_searches)
  try {
    if (!r.added) {
      if (!waiting) await subscribe(r, await shelf())
    } else {
      const match = sameAs(podcastOf(r), await shelf())
      if (match?.podcast.episodes) return arrived(r, match.podcast.episodes)
      if (Date.now() - r.searched_at! >= EPISODES_WAIT) {
        openProblem('podcast-no-episodes', `${r.title} is in Audiobookshelf but no episode arrived`, { inAudiobookshelf: !!match }, id)
      }
    }
  } catch (error) {
    // an app that is down is waited for, up to the limit
    if (!r.added && failed(error)) updateRequest(id, { failed_searches: r.failed_searches + 1, searched_at: Date.now() })
    if (!r.added && (failed(error) || Date.now() - r.asked_at >= EPISODES_WAIT)) {
      openProblem('podcast-not-added', `${r.title} could not be added to Audiobookshelf`, { error: (error as Error).message }, id)
    }
    throw error
  }
  if (!r.added && Date.now() - r.asked_at >= EPISODES_WAIT && requestRow(id)?.added === 0) {
    openProblem('podcast-not-added', `${r.title} could not be added to Audiobookshelf`, {}, id)
  }
}

export async function reconcilePodcasts(): Promise<void> {
  const rows = db().prepare("SELECT id FROM requests WHERE media_type = 'podcast' AND available_at IS NULL AND removing = 0").all() as { id: number }[]
  // the shelf is read once a round for the Requests that only wait for episodes; one that subscribes reads it itself, and the next reads it again
  let have: Promise<ShelfPodcast[]> | undefined
  for (const { id } of rows) {
    const waits = !!requestRow(id)?.added
    await attempt(`request ${id}`, () => lock(id, () => step(id, () => (waits ? (have ??= shelfPodcasts()) : shelfPodcasts()))))
    if (!waits) have = undefined // it may have subscribed
  }
}
