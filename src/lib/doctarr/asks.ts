// Everything that deletes. The Doctarr can only propose; performAsk is called from the Discord button handler and nowhere else.
import type { Account } from '../accounts.ts'
import { arr } from '../apps/arr.ts'
import { qbit } from '../apps/qbit.ts'
import { audit } from '../audit.ts'
import { db } from '../db.ts'
import { discordReady } from '../discord/rest.ts'
import { getRequest, removeRequest } from '../requests/index.ts'
import { albumsOf, requestRow } from '../requests/store.ts'
import { code, size } from './rules.ts'
import { addAsk, type Ask, pendingAsks, setOutcome } from './store.ts'

const MAX_PENDING = 10

export function adminAccount(): Account {
  const admin = db().prepare("SELECT id, username, role FROM accounts WHERE role = 'admin'").get() as Account | undefined
  if (!admin) throw new Error('There is no Admin account')
  return admin
}

/** What is there now, looked up by Arrmy itself: the words in the question never come from Claude. */
async function look(action: Ask['action'], target: string): Promise<{ name: string; text: string }> {
  if (action === 'torrent') {
    if (!/^([0-9a-f]{40}|[0-9a-f]{64})$/i.test(target)) throw new Error('That is not a torrent hash')
    const [t] = await qbit.get<{ name: string; size: number; save_path: string }[]>('/torrents/info', { hashes: target })
    if (!t) throw new Error('qBittorrent has no torrent with that hash')
    if (!/^\/data\/torrents\/(movies|tv)\/?$/.test(t.save_path)) throw new Error('That torrent is not in the movies or TV download folder')
    return { name: t.name, text: `Delete the torrent ${code(t.name)} and its downloaded files (${size(t.size)}). A copy already in the library stays.` }
  }
  if (!/^\d{1,9}$/.test(target)) throw new Error('That is not an id')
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

export async function proposeAsk(problemId: number, action: Ask['action'], target: string): Promise<string> {
  if (!discordReady()) throw new Error('Discord is not set up, so the Admin cannot be asked. Nothing can be deleted')
  if (!['movie', 'show', 'torrent', 'request'].includes(action)) throw new Error('Unknown action')
  if ((action === 'movie' || action === 'show') && /^\d{1,9}$/.test(target)) {
    // with a Request, the Request goes too, or Arrmy would download it again
    const request = db().prepare('SELECT id FROM requests WHERE media_type = ? AND app_id = ?').get(action === 'movie' ? 'movie' : 'tv', Number(target))
    if (request) [action, target] = ['request', String(request.id)]
  }
  const { name, text } = await look(action, target)
  const pending = pendingAsks(problemId)
  if (pending.some((a) => a.action === action && a.target === target)) return `The Admin is already being asked: ${text}`
  if (pending.length >= MAX_PENDING) throw new Error(`The Admin already has ${MAX_PENDING} questions open about this`)
  addAsk({ problem_id: problemId, action, target, name, text })
  return `Nothing is deleted. When you finish, the Admin is asked: ${text}`
}

/** After the Admin's click. Looks again first: an id can mean something else by now. */
export async function performAsk(ask: Ask): Promise<string> {
  let outcome: string
  try {
    const now = await look(ask.action, ask.target)
    if (now.name !== ask.name) throw new Error('It is not the same thing any more')
    const admin = adminAccount()
    audit(admin.username, 'Approved a deletion in Discord', { action: ask.action, target: ask.target, name: ask.name })
    if (ask.action === 'request') await removeRequest(admin, Number(ask.target))
    else if (ask.action === 'torrent') await qbit.post('/torrents/delete', { hashes: ask.target, deleteFiles: 'true' })
    else await arr(ask.action === 'movie' ? 'radarr' : 'sonarr').del(`/${ask.action === 'movie' ? 'movie' : 'series'}/${ask.target}?deleteFiles=true`)
    outcome = `Done: ${ask.text}`
  } catch (error) {
    outcome = `Nothing was deleted: ${(error as Error).message}`
  }
  setOutcome(ask.id, outcome)
  return outcome
}
