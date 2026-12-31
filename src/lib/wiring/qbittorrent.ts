import { qbit } from '../apps/qbit.ts'

/** 2 MB/s, in bytes per second. It protects everyone else on the network: never raise it. */
const UPLOAD_CAP = 2 * 1024 * 1024
const EXCLUDED = ['*.lnk', '*.scr', '*.arj']

export async function qbittorrent(): Promise<void> {
  const prefs = await qbit.get<Record<string, unknown>>('/app/preferences')
  const change: Record<string, unknown> = {}
  // 0 is unlimited. The alternative limit replaces the global one when switched on, so it is capped too.
  for (const key of ['up_limit', 'alt_up_limit']) {
    const limit = prefs[key] as number
    if (!(limit > 0 && limit <= UPLOAD_CAP)) change[key] = UPLOAD_CAP
  }
  // automatic management is what makes a category's folder apply; no limits means seeding forever
  // host header validation refuses every browser: the port outside Docker is never qBittorrent's own 8080
  // the login also from localhost, which is every app in gluetun's network and whoever uses its proxy
  // shortcuts and screensavers in a release are malware, never media. The Admin's own exclusions stay.
  const excluded = String(prefs.excluded_file_names ?? '').split('\n').filter(Boolean)
  const missing = EXCLUDED.filter((name) => !excluded.includes(name))
  if (missing.length) change.excluded_file_names = [...excluded, ...missing].join('\n')
  const wanted = { excluded_file_names_enabled: true, bypass_local_auth: false, bypass_auth_subnet_whitelist_enabled: false, web_ui_host_header_validation_enabled: false, auto_tmm_enabled: true, max_ratio_enabled: false, max_seeding_time_enabled: false, max_inactive_seeding_time_enabled: false }
  for (const [key, value] of Object.entries(wanted)) if (prefs[key] !== value) change[key] = value
  if (Object.keys(change).length) await qbit.post('/app/setPreferences', { json: JSON.stringify(change) })

  const categories = await qbit.get<Record<string, { savePath: string }>>('/torrents/categories')
  for (const category of ['movies', 'tv', 'music', 'manga']) {
    const savePath = `/data/torrents/${category}`
    const current = categories[category]
    if (current?.savePath === savePath) continue
    await qbit.post(`/torrents/${current ? 'editCategory' : 'createCategory'}`, { category, savePath })
  }
  // only ever created: older book torrents seed in an existing "books" category, and changing its folder would move them
  if (!categories.books) await qbit.post('/torrents/createCategory', { category: 'books', savePath: '/data/torrents/books' })
}
