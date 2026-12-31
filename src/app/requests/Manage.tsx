import { ActionForm } from '../sign-in/ActionForm.tsx'
import { removeAction, searchAgainAction, tryAnotherReleaseAction } from './actions.ts'

/** The Admin's buttons for one Request. Each action checks the account itself. */
export function Manage({ id, title }: { id: number; title: string }) {
  const hidden = <input type="hidden" name="id" value={id} />
  return (
    <div className="manage">
      <ActionForm action={searchAgainAction} submit="Search again">{hidden}</ActionForm>
      <ActionForm action={tryAnotherReleaseAction} submit="Try another release">{hidden}</ActionForm>
      <details className="remove">
        <summary>Remove {title}</summary>
        <p>Removing this Request deletes its files and downloads. This cannot be undone.</p>
        <ActionForm action={removeAction} submit="Remove and delete files">
          {hidden}
          <label><input type="checkbox" name="confirm" value="yes" required /> Yes, delete the files of {title}</label>
        </ActionForm>
      </details>
    </div>
  )
}
