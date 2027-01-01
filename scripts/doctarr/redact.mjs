// Everything `get` and `fix` say passes through here before Claude, the run log or Discord sees it.
const NAME = String.raw`api[_-]?key|apikey|password|passwd|passphrase|pass_?key|torrent_pass|auth_?key|rss_?key|nzb_?key|private_?key|pre_?shared|captcha_?key|pwd|token|secret|cookie|pbkdf2|credential`
const SECRET_KEY = new RegExp(`${NAME}|^(user|username|pass|key|cert|encrypted_key)$`, 'i')

const TAGGED = new RegExp(`(<[^<>/]{0,60}(?:${NAME})[^<>]{0,60}>)[^<]*`, 'gi')
// starts at the name itself: anything before it would make this slow on one long word
const ASSIGNED = new RegExp(String.raw`((?:${NAME}|(?<![\w-])pass(?![a-z]))[\w-]{0,60}["']?\s{0,20}(?:=|:|%3D)\s{0,20})("(?:[^"\\]|\\.)*"|'[^']*'|[^\s&,;<"'}]+)`, 'gi')

const empty = (v) => v === null || v === '' || (typeof v === 'object' && !Object.keys(v).length)

function walk(value) {
  if (Array.isArray(value)) return value.map(walk)
  if (!value || typeof value !== 'object') return value
  // Radarr, Sonarr and Prowlarr keep settings as { name: 'apiKey', value: '...', privacy: 'apiKey' }
  // and a cookie is { domain, name, value }
  const field = 'value' in value && ('domain' in value || SECRET_KEY.test(value.name ?? '') || (value.privacy && value.privacy !== 'normal'))
  return Object.fromEntries(Object.entries(value).map(([key, v]) => [
    key, (SECRET_KEY.test(key) || (field && key === 'value')) && !empty(v) ? '***' : walk(v),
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
      .replace(/(\/announce\/)[^\s"'<>?]+/gi, '$1***')
      .replace(/([?&](?:k|key|pass|auth|sid|pid)=)[^&\s"'<>]+/gi, '$1***')
      .replace(TAGGED, '$1***')
      .replace(ASSIGNED, '$1***')
  }
}
