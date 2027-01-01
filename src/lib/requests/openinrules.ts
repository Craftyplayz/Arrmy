// The link behind "Open in …", without I/O. What shown_as holds: Plex's ratingKey, Audiobookshelf's library item id,
// or Kavita's "libraryId/seriesId".
import { publicUrl } from '../publicUrl.ts'
import type { MediaType } from './rules.ts'

/** null: no button. domain is PUBLIC_DOMAIN unless a test gives one. */
export function openIn(type: MediaType, shownAs: string | null, machineId: string | null, domain?: string): { app: string; url: string } | null {
  const link = (app: string, shape: RegExp, url: (key: string) => string | null) => {
    const to = shownAs && shape.test(shownAs) ? url(shownAs) : null
    return to ? { app, url: to } : null
  }
  if (type === 'movie' || type === 'tv' || type === 'music') {
    return link('Plex', /^\d+$/, (key) => machineId
      && `https://app.plex.tv/desktop/#!/server/${encodeURIComponent(machineId)}/details?key=${encodeURIComponent(`/library/metadata/${key}`)}`)
  }
  // Audiobookshelf serves its pages under /audiobookshelf
  if (type === 'audiobook') return link('Audiobookshelf', /^[\w-]+$/, (id) => publicUrl('books', `/audiobookshelf/item/${id}`, domain))
  if (type === 'ebook') return link('Kavita', /^\d+\/\d+$/, (ids) => publicUrl('kavita', `/library/${ids.replace('/', '/series/')}`, domain))
  return null
}
