// Everything `get` and `fix` say passes through here before Claude, the run log or Discord sees it.
const NAME = String.raw`api[_-]?key|apikey|password|passwd|passphrase|pass_?key|torrent_pass|auth_?key|rss_?key|nzb_?key|private_?key|preshared|token|secret|cookie|pbkdf2|credential`
const SECRET_KEY = new RegExp(`${NAME}|^(user|username|pass|key|cert|encrypted_key)$`, 'i')

function walk(value) {
  if (Array.isArray(value)) return value.map(walk)
  if (!value || typeof value !== 'object') return value
  // Radarr, Sonarr and Prowlarr keep settings as { name: 'apiKey', value: '...', privacy: 'apiKey' }
  const field = 'value' in value && (SECRET_KEY.test(value.name ?? '') || (value.privacy && value.privacy !== 'normal'))
  return Object.fromEntries(Object.entries(value).map(([key, v]) => [
    key, (SECRET_KEY.test(key) && ['string', 'number'].includes(typeof v) && v !== '') || (field && key === 'value') ? '***' : walk(v),
  ]))
}

export function redactor(secrets) {
  const values = [...new Set(secrets.filter((s) => s && s.length >= 4).flatMap((s) => [s, encodeURIComponent(s), JSON.stringify(s).slice(1, -1)]))]
    .sort((a, b) => b.length - a.length)
  return (input) => {
    let text = String(input)
    try { text = JSON.stringify(walk(JSON.parse(text)), null, 1) } catch {} // not JSON: the patterns below still apply
    for (const value of values) text = text.replaceAll(value, '***')
    return text
      .replace(/\b(set-cookie|cookie|authorization)\b(["']?\s*[:=]\s*).+/gi, '$1$2***')
      .replace(/\b(bearer|basic)\s+[\w.~+/=-]{8,}/gi, '$1 ***')
      .replace(/\beyJ[\w-]{16,}[\w.-]*/g, '***')
      .replace(/(:\/\/)[^\s/@"']+@/g, '$1***@')
      .replace(/\/[0-9a-z]{16,}(\/announce)/gi, '/***$1')
      .replace(new RegExp(`(<[^<>/]*(?:${NAME})[^<>]*>)[^<]*`, 'gi'), '$1***')
      .replace(new RegExp(String.raw`([\w\\.-]*(?:${NAME})[\w-]*["']?\s*(?:=|:|%3D)\s*)("(?:[^"\\]|\\.)*"|'[^']*'|[^\s&,;<"'}]+)`, 'gi'), '$1***')
  }
}
