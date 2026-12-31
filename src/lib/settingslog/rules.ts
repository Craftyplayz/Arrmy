// Settings as `path -> value`, with secrets hidden before anything is stored. No I/O.
import { createHmac } from 'node:crypto'

/** What is shown, or [what is shown, HMAC of the real value] when something is hidden. */
export type Entry = string | [string, string]
export type Snapshot = Record<string, Entry>
export type Change = { path: string; old: string | null; new: string | null }

const HIDDEN = '(hidden)'
const SECRET = /key|token|password|passwd|passphrase|pwd|secret|cookie|credential|pbkdf2|salt|webhook|header/i

// Left out of every app: values that change by themselves, or with an app or indexer definition update, not by anyone's choice.
const IGNORED = new Set([
  'id', // items are keyed by name; an id only changes when something is made again
  'added', 'lastSyncTime', 'lastExecutionTime', // timestamps
  'freeSpace', 'totalSpace', 'accessible', 'unmappedFolders', // root folders: the disk, not a setting
  'capabilities', 'indexerUrls', 'legacyUrls', 'description', 'infoLink', 'sortName', 'message', 'presets', // definitions
])

function cleanUrl(url: string): string {
  // Apprise and database addresses (discord://, tgram://, postgresql://) keep the secret anywhere in them
  if (!/^(https?|udp|wss?):/i.test(url)) return HIDDEN
  return url
    .replace(/(:\/\/)[^/?#]*@/, `$1${HIDDEN}@`)
    .replace(/[?#].*/, `?${HIDDEN}`)
    .replace(/(\/webhooks\/|\/announce\/|\/bot(?=\d+:))[^?]+/i, `$1${HIDDEN}`)
    .replace(/\/[0-9a-z]{10,}(?=\/announce)/i, `/${HIDDEN}`)
}

const clean = (text: string) => text
  .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>,;|]+/gi, cleanUrl)
  // a key written into a command or a path, such as a custom script's arguments
  .replace(/((?:apikey|api_key|passkey|token|password|passwd|secret)[=:]\s*)(?!\(hidden\))[^\s&"']+/gi, `$1${HIDDEN}`)

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** What a list item is called, so that reordering a list is not a change. */
function nameOf(item: Record<string, any>): string | undefined {
  const name = item.name || item.path || item.label || item.title || item.quality?.name
    || (item.remotePath && `${item.host} ${item.remotePath}`)
  return typeof name === 'string' ? clean(name) : undefined
}

export function flatten(settings: unknown, secret: string): Snapshot {
  const out: Snapshot = {}
  const mac = (value: unknown) => createHmac('sha256', secret).update(JSON.stringify(value) ?? '').digest('hex')
  const leaf = (path: string, value: unknown, hide: boolean) => {
    if (hide) return void (out[path] = [HIDDEN, mac(value)])
    const real = JSON.stringify(value) ?? 'null'
    const shown = JSON.stringify(value ?? null, (_, v) => (typeof v === 'string' ? clean(v) : v))
    out[path] = shown === real ? shown : [shown, mac(value)]
  }
  const walk = (path: string, value: unknown, key: string) => {
    const under = (part: string) => (path ? `${path}/${part}` : part)
    if (isObject(value) && Object.keys(value).length) {
      for (const [k, v] of Object.entries(value)) {
        if (IGNORED.has(k)) continue
        if (SECRET.test(k)) leaf(under(k), v, true)
        else walk(under(k), v, k)
      }
    } else if (Array.isArray(value) && value.length && value.every(isObject)) {
      const seen = new Map<string, number>()
      const names = value.map((item, i) => {
        const name = nameOf(item) ?? String(i)
        const n = (seen.get(name) ?? 0) + 1
        seen.set(name, n)
        return n > 1 ? `${name} #${n}` : name
      })
      // the order of a quality profile's items is its order of preference
      if (key === 'items') leaf(under('(order)'), names, false)
      value.forEach((item, i) => {
        // Radarr, Sonarr and Prowlarr keep settings as { name, value, privacy, label, helpText... }
        if (key !== 'fields') return walk(under(names[i]!), item, '')
        const hide = SECRET.test(String(item.name)) || (!!item.privacy && item.privacy !== 'normal')
        if (hide) leaf(under(names[i]!), item.value, true)
        else walk(under(names[i]!), item.value ?? null, '')
      })
    } else leaf(path, value, false)
  }
  walk('', settings, '')
  return out
}

export function diff(before: Snapshot, after: Snapshot): Change[] {
  const shown = (e: Entry | undefined) => (e === undefined ? null : typeof e === 'string' ? e : e[0])
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()
    .filter((path) => JSON.stringify(before[path]) !== JSON.stringify(after[path]))
    .map((path) => ({ path, old: shown(before[path]), new: shown(after[path]) }))
}
