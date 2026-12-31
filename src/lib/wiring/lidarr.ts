// Lidarr: folders, naming, quality and metadata profiles, download clients, webhook. Its API is v1.
import { arr } from '../apps/arr.ts'
import { defaultDelay, downloadClients, patch, webhook } from './mediaarr.ts'
import { PROFILE_NAME, profileKey } from './qualityrules.ts'
import { getSetting } from './settings.ts'

const ROOT = '/data/media/music'
const NAMING = {
  renameTracks: true,
  replaceIllegalCharacters: true,
  artistFolderFormat: '{Artist Name}',
  standardTrackFormat: '{Album Title} ({Release Year})/{track:00} - {Track Title}',
  // the disc number keeps a second disc's track 1 from taking the first's name
  multiDiscTrackFormat: '{Album Title} ({Release Year})/{medium:00}-{track:00} - {Track Title}',
}
// worst first, as Lidarr ranks them; anything else (WAV, AAC, OGG, very low or unknown bitrates) is never grabbed
const LOSSY = ['MP3-128', 'MP3-160', 'MP3-192', 'MP3-VBR-V2', 'MP3-224', 'MP3-256', 'MP3-VBR-V0', 'MP3-320']
const LOSSLESS = ['APE', 'WavPack', 'ALAC', 'ALAC 24bit', 'FLAC', 'FLAC 24bit']
const LOSSLESS_ID = 1000

type Quality = { id: number; name: string }
type SchemaItem = { quality?: Quality; items?: SchemaItem[] }
type Named = { id: number; name: string }

const qualitiesOf = (items: SchemaItem[]): Quality[] => items.flatMap((i) => (i.quality ? [i.quality] : qualitiesOf(i.items ?? [])))

/** schema is /qualityprofile/schema; Lidarr insists on every quality, and on every custom format. */
export function musicQualityProfile(schema: { items: SchemaItem[] }, formats: Named[]) {
  const all = qualitiesOf(schema.items)
  const item = (quality: Quality, allowed: boolean) => ({ quality, items: [], allowed })
  const pick = (names: string[]) => names.flatMap((name) => all.filter((q) => q.name === name))
  return {
    name: PROFILE_NAME,
    upgradeAllowed: true,
    cutoff: LOSSLESS_ID, // lossless is final
    items: [
      ...all.filter((q) => !LOSSY.includes(q.name) && !LOSSLESS.includes(q.name)).map((q) => item(q, false)),
      ...pick(LOSSY).map((q) => item(q, true)),
      { id: LOSSLESS_ID, name: 'Lossless', allowed: true, items: pick(LOSSLESS).map((q) => item(q, true)) },
    ],
    minFormatScore: 0,
    cutoffFormatScore: 0,
    formatItems: formats.map((f) => ({ format: f.id, name: f.name, score: 0 })),
  }
}

type TypeItem = { albumType?: Named; releaseStatus?: Named; allowed: boolean }
type MetadataProfile = { id?: number; name: string; primaryAlbumTypes: TypeItem[]; secondaryAlbumTypes: TypeItem[]; releaseStatuses: TypeItem[] }

/** Albums and EPs, studio only (no live albums or compilations), official releases. */
export function musicMetadataProfile(schema: MetadataProfile): MetadataProfile {
  const allow = (items: TypeItem[], names: string[]) => items.map((i) => ({ ...i, allowed: names.includes((i.albumType ?? i.releaseStatus)!.name) }))
  return {
    name: PROFILE_NAME,
    primaryAlbumTypes: allow(schema.primaryAlbumTypes, ['Album', 'EP']),
    secondaryAlbumTypes: allow(schema.secondaryAlbumTypes, ['Studio']),
    releaseStatuses: allow(schema.releaseStatuses, ['Official']),
  }
}

const allowedKey = (p: MetadataProfile) =>
  JSON.stringify([p.primaryAlbumTypes, p.secondaryAlbumTypes, p.releaseStatuses].map((items) =>
    items.filter((i) => i.allowed).map((i) => (i.albumType ?? i.releaseStatus)!.id).sort()))

/** Creates the profile named Arrmy, or puts it back as wanted; its id. */
async function ensureProfile<T extends object>(path: string, wanted: T, key: (p: any) => string): Promise<number> {
  const api = arr('lidarr')
  const found = (await api.get<Named[]>(path)).find((p) => p.name === PROFILE_NAME)
  if (!found) return (await api.post<Named>(path, wanted)).id
  if (key(found) !== key(wanted)) await api.put(`${path}/${found.id}`, { id: found.id, ...wanted })
  return found.id
}

// A root folder needs both profiles. Nothing is monitored by default: only Requests choose what to download.
async function rootFolder(defaultQualityProfileId: number, defaultMetadataProfileId: number) {
  const api = arr('lidarr')
  const found = (await api.get<{ id: number; path: string; defaultQualityProfileId: number; defaultMetadataProfileId: number }[]>('/rootfolder'))
    .find((r) => r.path.replace(/\/$/, '') === ROOT)
  const wanted = { defaultQualityProfileId, defaultMetadataProfileId, defaultMonitorOption: 'none', defaultNewItemMonitorOption: 'none' }
  if (!found) await api.post('/rootfolder', { name: 'Music', path: ROOT, defaultTags: [], ...wanted })
  else if (Object.entries(wanted).some(([k, v]) => (found as Record<string, unknown>)[k] !== v)) await api.put(`/rootfolder/${found.id}`, { ...found, ...wanted })
}

type DelayItem = { protocol: string; allowed: boolean }

/** Lidarr's delay profile is a list of protocols, the preferred one first. */
async function delay(usenet: boolean) {
  const current = await defaultDelay<{ id: number; tags: number[]; items: DelayItem[] }>('lidarr')
  const order = usenet ? ['UsenetDownloadProtocol', 'TorrentDownloadProtocol'] : ['TorrentDownloadProtocol', 'UsenetDownloadProtocol']
  const rank = (i: DelayItem) => (order.indexOf(i.protocol) + 1) || order.length + 1
  const items = current.items.toSorted((a, b) => rank(a) - rank(b))
    .map((i) => (order.includes(i.protocol) ? { ...i, allowed: usenet || i.protocol === 'TorrentDownloadProtocol' } : i))
  if (JSON.stringify(items) !== JSON.stringify(current.items)) await arr('lidarr').put(`/delayprofile/${current.id}`, { ...current, items })
}

export async function lidarr(): Promise<void> {
  const api = arr('lidarr')
  await patch('lidarr', '/config/mediamanagement', { copyUsingHardlinks: true, downloadPropersAndRepacks: 'doNotPrefer' })
  await patch('lidarr', '/config/naming', NAMING)
  // writing tags would change files a torrent is still seeding: they are hard links of them
  await patch('lidarr', '/config/metadataprovider', { writeAudioTags: 'no', scrubAudioTags: false })
  // Arrmy swaps failed downloads itself: the app searching too could grab twice
  await patch('lidarr', '/config/downloadclient', { autoRedownloadFailed: false, autoRedownloadFailedFromInteractiveSearch: false })
  await patch('lidarr', '/config/indexer', { maximumSize: 0 })

  const quality = musicQualityProfile(await api.get('/qualityprofile/schema'), await api.get('/customformat'))
  const qualityId = await ensureProfile('/qualityprofile', quality, profileKey)
  const metadata = musicMetadataProfile(await api.get('/metadataprofile/schema'))
  await rootFolder(qualityId, await ensureProfile('/metadataprofile', metadata, allowedKey))

  const usenet = getSetting('usenet.enabled') === '1'
  await downloadClients('lidarr', { musicCategory: 'music' }, usenet)
  await delay(usenet)
  await webhook('lidarr', { onGrab: true, onReleaseImport: true, onUpgrade: true, onDownloadFailure: true, onImportFailure: true, onHealthIssue: true, includeHealthWarnings: true, onHealthRestored: true })
}
