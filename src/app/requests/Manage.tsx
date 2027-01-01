import type { MediaType } from '../../lib/requests/rules.ts'
import { ActionForm } from '../sign-in/ActionForm.tsx'
import { removeAction, searchAgainAction, tryAnotherReleaseAction } from './actions.ts'
import { isBookType } from './view.ts'

/** The Admin's buttons for one Request. Each action checks the account itself. */
export function Manage({ id, title, mediaType }: { id: number; title: string; mediaType: MediaType }) {
  const book = isBookType(mediaType) // LazyLibrarian picks the releases, and Remove keeps the files
  const podcast = mediaType === 'podcast', kept = book || podcast || mediaType === 'manga' || mediaType === 'comic'
  const hidden = <input type="hidden" name="id" value={id} />
  return (
    <div className="manage">
      <div className="acts">
        <ActionForm action={searchAgainAction} submit={podcast ? 'Try again' : 'Search again'}>{hidden}</ActionForm>
        {!kept && <ActionForm action={tryAnotherReleaseAction} submit="Try another release">{hidden}</ActionForm>}
      </div>
      <Remove id={id} title={title} mediaType={mediaType} />
    </div>
  )
}

/** Remove alone, for a list where nothing else is offered. */
export function Remove({ id, title, mediaType }: { id: number; title: string; mediaType: MediaType }) {
  const book = isBookType(mediaType), podcast = mediaType === 'podcast', manga = mediaType === 'manga', comic = mediaType === 'comic', kept = book || podcast || manga || comic
  const hidden = <input type="hidden" name="id" value={id} />
  return (
    <details className="remove">
      <summary>Remove {title}</summary>
      <ActionForm className="in" button="btn danger" action={removeAction} submit={kept ? 'Remove' : 'Remove and delete files'}>
        <p>{comic ? 'Arrmy forgets this Request. A comic it added to Kapowarr is taken out, and its downloads are stopped; one that was there already stays in Kapowarr as it is. Files stay.' : manga ? 'Arrmy forgets this Request. A series it added to Mangarr is taken out, and its downloads are stopped; one that was there already stays in Mangarr as it is. Files stay.' : podcast ? 'Arrmy forgets this Request only. The podcast, its episodes and its files stay in Audiobookshelf, which goes on downloading new ones.' : book ? 'Arrmy forgets this Request and stops looking for its books. Files, downloads and torrents stay.' : mediaType === 'music' ? 'Removing this Request deletes every track of the requested albums, also tracks that were there before it, and their downloads. A download that holds other albums too is kept, and empty folders and artwork may stay. This cannot be undone.' : 'Removing this Request deletes its files and downloads. This cannot be undone.'}</p>
        {hidden}
        <label className="tick"><input type="checkbox" name="confirm" value="yes" required />{kept ? `Yes, forget ${title}` : `Yes, delete the files of ${title}`}</label>
      </ActionForm>
    </details>
  )
}
