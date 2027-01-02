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

export type Kind = 'poster' | 'backdrop' | 'face' | 'thumb' | 'card'
const WIDTH = { poster: 'w500', backdrop: 'w1280', face: 'w185', thumb: 'w185', card: 'w342' }

/** TMDB's full-size originals are several megabytes: the width a page needs is asked for instead.
 * thumb: a poster shown under 100 pixels wide, whatever width its address names: a fifth of the bytes of the usual one.
 * card: the same for a card on a screen that cannot show 500 pixels of it. */
export const sized = (url: string, kind: Kind) => (kind === 'thumb' || kind === 'card'
  ? url.replace(/^(https:\/\/image\.tmdb\.org\/t\/p\/)(?:original|w\d+)\//, `$1${WIDTH[kind]}/`).replace(TVDB_POSTER, '$1_t$2')
  : url.replace(/^(https:\/\/image\.tmdb\.org\/t\/p\/)original\//, `$1${WIDTH[kind]}/`))

// TheTVDB's posters are 680 pixels wide and 350 to 570 KB; name_t.jpg is the same one 340 wide, 50 to 190 KB
const TVDB_POSTER = /^(https:\/\/artworks\.thetvdb\.com\/banners\/(?:[\w-]+\/)*posters\/[\w-]+?)(?<!_t)(\.(?:jpg|png))$/
/** The full-size address of a small TheTVDB poster, for one that has no small version; null for any other address. */
export const fullSize = (url: string) => (/^https:\/\/artworks\.thetvdb\.com\/banners\/(?:[\w-]+\/)*posters\/[\w-]+_t\.(?:jpg|png)$/.test(url) ? url.replace(/_t(\.\w+)$/, '$1') : null)

export const MAX_BYTES = 8 * 1024 * 1024

/** Pictures kept in memory, the least recently asked for dropped first once they pass maxBytes together. One over maxEach is not kept. */
export function pictureStore(maxBytes: number, maxEach: number) {
  const kept = new Map<string, { type: string; bytes: Uint8Array }>()
  let total = 0
  return {
    get(url: string) {
      const hit = kept.get(url)
      if (hit) kept.delete(url), kept.set(url, hit) // asked for again: the last to go
      return hit
    },
    set(url: string, type: string, bytes: Uint8Array) {
      if (bytes.length > maxEach || kept.has(url)) return
      kept.set(url, { type, bytes })
      total += bytes.length
      for (const [old, picture] of kept) {
        if (total <= maxBytes) break
        kept.delete(old)
        total -= picture.bytes.length
      }
    },
  }
}
/** No SVG: it can carry script, and it would be served from Arrmy's own address. */
export const isPicture = (contentType: string | null) => /^image\/(jpeg|png|webp|gif|avif)\s*(;|$)/i.test(contentType ?? '')
