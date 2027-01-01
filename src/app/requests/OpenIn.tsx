// "Open in Plex, Audiobookshelf or Kavita" for what of a Request is Available. Anyone signed in may see it.
import { plexMachineId } from '../../lib/apps/plex.ts'
import { openIn } from '../../lib/requests/openinrules.ts'
import { booksOf, requestRow } from '../../lib/requests/store.ts'
import { isBook } from '../../lib/requests/rules.ts'

export async function OpenIn({ id }: { id: number }) {
  const r = requestRow(id)
  if (!r) return null
  // a series or author has a link for each book that is Available, whether or not all are
  const items = isBook(r.media_type)
    ? booksOf(id).filter((b) => b.available_at !== null).map((b) => ({ id: b.id, title: r.scope === 'title' ? '' : `${b.title} `, shownAs: b.shown_as }))
    : r.available_at !== null ? [{ id, title: '', shownAs: r.shown_as }] : []
  const plex = (r.media_type === 'movie' || r.media_type === 'tv' || r.media_type === 'music') && items.some((i) => i.shownAs)
  // a Plex that is down costs the button, not the page
  const machineId = plex ? await plexMachineId(3_000).catch(() => null) : null
  const links = items.flatMap((i) => {
    const link = openIn(r.media_type, i.shownAs, machineId)
    return link ? [{ ...i, ...link }] : []
  })
  if (!links.length) return null
  return (
    <div className="block" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
      {links.map((l) => <a key={l.id} className="btn" href={l.url} target="_blank" rel="noopener noreferrer">Open {l.title}in {l.app}</a>)}
    </div>
  )
}
