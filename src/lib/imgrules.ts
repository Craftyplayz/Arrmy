// Which pictures Arrmy fetches for a browser, so phones never contact the sites the art comes from.

/** The only sites pictures are fetched from: where the apps and catalogues keep their art, and where those sites redirect to.
 * Of archive.org only its download servers: the rest of it holds anyone's uploads and copies of other sites. */
const HOSTS = [
  /^image\.tmdb\.org$/, /^artworks\.thetvdb\.com$/, /^covers\.openlibrary\.org$/, /^archive\.org$/, /^[a-z0-9-]+\.(us|ca)\.archive\.org$/, /(^|\.)mzstatic\.com$/,
  /^cdn\.mangaupdates\.com$/, /^imagecache\.lidarr\.audio$/, /^assets\.fanart\.tv$/, /^coverartarchive\.org$/, /^assets\.hardcover\.app$/, /^comicvine\.gamespot\.com$/,
]

/** The address when it is one of those sites over plain https, or null. */
export function allowed(raw: string | null | undefined): URL | null {
  if (!raw || raw.length > 2000) return null
  let url: URL
  try { url = new URL(raw) } catch { return null }
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return null
  return HOSTS.some((host) => host.test(url.hostname)) ? url : null
}

export type Kind = 'poster' | 'backdrop' | 'face' | 'thumb'
const WIDTH = { poster: 'w500', backdrop: 'w1280', face: 'w185', thumb: 'w185' }

/** TMDB's full-size originals are several megabytes: the width a page needs is asked for instead.
 * thumb: a poster shown under 100 pixels wide, whatever width its address names: a fifth of the bytes of the usual one. */
export const sized = (url: string, kind: Kind) =>
  url.replace(kind === 'thumb' ? /^(https:\/\/image\.tmdb\.org\/t\/p\/)(?:original|w\d+)\// : /^(https:\/\/image\.tmdb\.org\/t\/p\/)original\//, `$1${WIDTH[kind]}/`)

export const MAX_BYTES = 8 * 1024 * 1024
/** No SVG: it can carry script, and it would be served from Arrmy's own address. */
export const isPicture = (contentType: string | null) => /^image\/(jpeg|png|webp|gif|avif)\s*(;|$)/i.test(contentType ?? '')
