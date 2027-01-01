// Everything that deletes, and the replacing of a reported file. The Doctarr can only propose; performAsk is called from the Discord button handler and nowhere else.
import type { Account } from '../accounts.ts'
import { arr } from '../apps/arr.ts'
import { qbit } from '../apps/qbit.ts'
import { audit } from '../audit.ts'
import { db } from '../db.ts'
import { discordReady } from '../discord/rest.ts'
import { listProblems } from '../problems.ts'
import { getRequest, grabRelease, removeRequest } from '../requests/index.ts'
import { noteReplacement } from '../requests/report.ts'
import { albumsOf, requestRow } from '../requests/store.ts'
import { code, size } from './rules.ts'
import { addAsk, type Ask, pendingAsks, savedReleases, setOutcome } from './store.ts'

const MAX_PENDING = 10

export function adminAccount(): Account {
  const admin = db().prepare("SELECT id, username, role FROM accounts WHERE role = 'admin'").get() as Account | undefined
  if (!admin) throw new Error('There is no Admin account')
  return admin
}

/** What is there now, looked up by Arrmy itself: the words in the question never come from Claude. */
async function look(action: Ask['action'], target: string, problemId: number): Promise<{ name: string; text: string }> {
  if (action === 'torrent') {
    if (!/^([0-9a-f]{40}|[0-9a-f]{64})$/i.test(target)) throw new Error('That is not a torrent hash')
    const [t] = await qbit.get<{ name: string; size: number; save_path: string }[]>('/torrents/info', { hashes: target })
    if (!t) throw new Error('qBittorrent has no torrent with that hash')
    if (!/^\/data\/torrents\/(movies|tv)\/?$/.test(t.save_path)) throw new Error('That torrent is not in the movies or TV download folder')
    return { name: t.name, text: `Delete the torrent ${code(t.name)} and its downloaded files (${size(t.size)}). A copy already in the library stays.` }
  }
  if (!/^\d{1,9}$/.test(target)) throw new Error('That is not an id')
  if (action === 'replace') {
    const { request, release } = replacement(problemId, target)
    // the release's name is the name: a newer list can hold another release under the same number
    return { name: release.title, text: `Replace the file of ${code(request.title)} with the release ${code(release.title)} (${size(release.size)}). The file there now is deleted once the new one is in the library.` }
  }
  if (action === 'request') {
    const request = getRequest(Number(target))
    if (!request) throw new Error('That Request no longer exists')
    // the seasons are part of the name: ones added after the question must not be deleted with it
    const seasons = request.seasons ? `, seasons ${request.seasons.toSorted((a, b) => a - b).join(', ')}` : ''
    // the albums too, for the same reason
    // their number first: a long list is cut off in Discord
    const albums = request.mediaType === 'music' ? albumsOf(requestRow(request.id)!).map((a) => a.title) : []
    const name = request.mediaType === 'music'
      ? `${request.title}, ${albums.length} ${albums.length === 1 ? 'album' : 'albums'}: ${albums.join(', ')}`
      : `${request.title} (${request.year ?? 'no year'})${seasons}`
    // a book Request's files stay: Remove only stops it
    return { name, text: `Remove the Request for ${code(name)}, ${['audiobook', 'ebook', 'podcast', 'manga', 'comic'].includes(request.mediaType) ? 'leaving its files where they are' : 'with every file it brought'}.` }
  }
  const item = await arr(action === 'movie' ? 'radarr' : 'sonarr').get<{ title: string; year: number; sizeOnDisk?: number; statistics?: { sizeOnDisk: number } }>(
    `/${action === 'movie' ? 'movie' : 'series'}/${target}`,
  )
  const name = `${item.title} (${item.year})`
  return { name, text: `Delete the ${action} ${code(name)} and its files from the disk (${size(item.sizeOnDisk ?? item.statistics?.sizeOnDisk ?? 0)}).` }
}

/** A Report is one person's word: its file is replaced only after the Admin's click. */
function replacement(problemId: number, target: string) {
  const problem = listProblems().find((p) => p.id === problemId)
  const request = problem?.kind.startsWith('reported:') && problem.requestId !== null ? getRequest(problem.requestId) : null
  if (!problem || !request) throw new Error('That is not an open reported fault')
  const release = savedReleases(problemId)?.list[Number(target) - 1]
  if (!release) throw new Error(`There is no number ${target} in the latest list. See \`get releases\``)
  return { problem, request, release }
}

export async function proposeAsk(problemId: number, action: Ask['action'], target: string): Promise<string> {
  if (!discordReady()) throw new Error('Discord is not set up, so the Admin cannot be asked. Nothing can be deleted')
  if (!['movie', 'show', 'torrent', 'request', 'replace'].includes(action)) throw new Error('Unknown action')
  if ((action === 'movie' || action === 'show') && /^\d{1,9}$/.test(target)) {
    // with a Request, the Request goes too, or Arrmy would download it again
    const request = db().prepare('SELECT id FROM requests WHERE media_type = ? AND app_id = ?').get(action === 'movie' ? 'movie' : 'tv', Number(target))
    if (request) [action, target] = ['request', String(request.id)]
  }
  const { name, text } = await look(action, target, problemId)
  const pending = pendingAsks(problemId)
  if (pending.some((a) => a.action === action && a.target === target)) return `The Admin is already being asked: ${text}`
  if (pending.length >= MAX_PENDING) throw new Error(`The Admin already has ${MAX_PENDING} questions open about this`)
  addAsk({ problem_id: problemId, action, target, name, text })
  return `Nothing is deleted or replaced. When you finish, the Admin is asked: ${text}`
}

/** After the Admin's click. Looks again first: an id can mean something else by now. */
export async function performAsk(ask: Ask): Promise<string> {
  let outcome: string
  try {
    const now = await look(ask.action, ask.target, ask.problem_id)
    if (now.name !== ask.name) throw new Error('It is not the same thing any more')
    const admin = adminAccount()
    audit(admin.username, ask.action === 'replace' ? 'Approved a replacement in Discord' : 'Approved a deletion in Discord', { action: ask.action, target: ask.target, name: ask.name })
    if (ask.action === 'replace') {
      const { problem, request, release } = replacement(ask.problem_id, ask.target)
      await grabRelease(request.id, release)
      noteReplacement(problem)
    } else if (ask.action === 'request') await removeRequest(admin, Number(ask.target))
    else if (ask.action === 'torrent') await qbit.post('/torrents/delete', { hashes: ask.target, deleteFiles: 'true' })
    else await arr(ask.action === 'movie' ? 'radarr' : 'sonarr').del(`/${ask.action === 'movie' ? 'movie' : 'series'}/${ask.target}?deleteFiles=true`)
    outcome = ask.action === 'replace' ? `Downloading ${code(ask.name)} now.` : `Done: ${ask.text}`
  } catch (error) {
    outcome = `Nothing was deleted: ${(error as Error).message}`
  }
  setOutcome(ask.id, outcome)
  return outcome
}
