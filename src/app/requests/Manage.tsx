import type { MediaType } from '../../lib/requests/rules.ts'
import { ActionForm } from '../sign-in/ActionForm.tsx'
import { removeAction, searchAgainAction, tryAnotherReleaseAction } from './actions.ts'
import { isBookType } from './view.ts'

/** The Admin's buttons for one Request. Each action checks the account itself. */
export function Manage({ id, title, mediaType }: { id: number; title: string; mediaType: MediaType }) {
  const book = isBookType(mediaType) // LazyLibrarian picks the releases, and Remove keeps the files
  const podcast = mediaType === 'podcast', kept = book || podcast
  const hidden = <input type="hidden" name="id" value={id} />
  return (
    <div className="manage">
      <div className="acts">
        <ActionForm action={searchAgainAction} submit={podcast ? 'Try again' : 'Search again'}>{hidden}</ActionForm>
        {!kept && <ActionForm action={tryAnotherReleaseAction} submit="Try another release">{hidden}</ActionForm>}
      </div>
      <details className="remove">
        <summary>Remove {title}</summary>
        <ActionForm className="in" button="btn danger" action={removeAction} submit={kept ? 'Remove' : 'Remove and delete files'}>
          <p>{podcast ? 'Arrmy forgets this Request only. The podcast, its episodes and its files stay in Audiobookshelf, which goes on downloading new ones.' : book ? 'Arrmy forgets this Request and stops looking for its books. Files, downloads and torrents stay.' : 'Removing this Request deletes its files and downloads. This cannot be undone.'}</p>
          {hidden}
          <label className="tick"><input type="checkbox" name="confirm" value="yes" required />{kept ? `Yes, forget ${title}` : `Yes, delete the files of ${title}`}</label>
        </ActionForm>
      </details>
    </div>
  )
}
