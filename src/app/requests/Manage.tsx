import type { MediaType } from '../../lib/requests/rules.ts'
import { ActionForm } from '../sign-in/ActionForm.tsx'
import { removeAction, searchAgainAction, tryAnotherReleaseAction } from './actions.ts'
import { isBookType } from './view.ts'

/** The Admin's buttons for one Request. Each action checks the account itself. */
export function Manage({ id, title, mediaType }: { id: number; title: string; mediaType: MediaType }) {
  const book = isBookType(mediaType) // LazyLibrarian picks the releases, and Remove keeps the files
  const hidden = <input type="hidden" name="id" value={id} />
  return (
    <div className="manage">
      <div className="acts">
        <ActionForm action={searchAgainAction} submit="Search again">{hidden}</ActionForm>
        {!book && <ActionForm action={tryAnotherReleaseAction} submit="Try another release">{hidden}</ActionForm>}
      </div>
      <details className="remove">
        <summary>Remove {title}</summary>
        <ActionForm className="in" button="btn danger" action={removeAction} submit={book ? 'Remove' : 'Remove and delete files'}>
          <p>{book ? 'Arrmy forgets this Request and stops looking for its books. Files, downloads and torrents stay.' : 'Removing this Request deletes its files and downloads. This cannot be undone.'}</p>
          {hidden}
          <label className="tick"><input type="checkbox" name="confirm" value="yes" required />{book ? `Yes, forget ${title}` : `Yes, delete the files of ${title}`}</label>
        </ActionForm>
      </details>
    </div>
  )
}
