import { listAccounts } from '../../../lib/accounts.ts'
import { requireAdmin } from '../../../lib/auth/session.ts'
import { ActionForm } from '../../sign-in/ActionForm.tsx'
import { createAction, deleteAction, resetAction } from './actions.ts'

export async function AccountsPanel() {
  await requireAdmin()
  return (
    <section>
      <h2>Accounts</h2>
      <ul>
        {listAccounts().map(({ id, username, role }) => (
          <li key={id}>
            {username} ({role === 'admin' ? 'Admin' : 'Requester'})
            {role === 'requester' && (
              <>
                <details>
                  <summary>Reset password for {username}</summary>
                  <ActionForm action={resetAction} submit="Reset password">
                    <input type="hidden" name="id" value={id} />
                    <label>New password <input name="password" type="password" autoComplete="new-password" minLength={10} maxLength={200} required /></label>
                  </ActionForm>
                </details>
                <details>
                  <summary>Delete {username}</summary>
                  <ActionForm action={deleteAction} submit="Delete this account">
                    <input type="hidden" name="id" value={id} />
                  </ActionForm>
                </details>
              </>
            )}
          </li>
        ))}
      </ul>
      <h3>New Requester</h3>
      <ActionForm action={createAction} submit="Create account">
        <label>Username <input name="username" autoComplete="off" autoCapitalize="none" spellCheck={false} minLength={2} maxLength={32} required /></label>
        <label>Password <input name="password" type="password" autoComplete="new-password" minLength={10} maxLength={200} required /></label>
      </ActionForm>
    </section>
  )
}
