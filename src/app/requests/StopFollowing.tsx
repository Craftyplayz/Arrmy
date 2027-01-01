import { ActionForm } from '../sign-in/ActionForm.tsx'
import { stopFollowingAction } from './follow-actions.ts'

/** The Admin's alone: the page shows it only to the Admin, for a Request that follows its show. */
export function StopFollowing({ id }: { id: number }) {
  return (
    <ActionForm action={stopFollowingAction} submit="Stop adding new seasons">
      <input type="hidden" name="id" value={id} />
    </ActionForm>
  )
}
