import { listAccounts, playNames } from '../../../lib/accounts.ts'
import { requireAdmin } from '../../../lib/auth/session.ts'
import { sharedAccounts } from '../../../lib/shared-accounts/index.ts'
import { plexInviteSays } from '../../../lib/shared-accounts/plex.ts'
import { ActionForm } from '../../sign-in/ActionForm.tsx'
import { createAction, deleteAction, playsAsAction, plexInviteAction, resetAction } from './actions.ts'

export async function AccountsPanel() {
  await requireAdmin()
  const { names, chosen } = playNames()
  return (
    <section>
      <h2>Accounts</h2>
      <ul>
        {listAccounts().map(({ id, username, role }) => (
          <li key={id}>
            {username} ({role === 'admin' ? 'Admin' : 'Requester'})
            <details>
              <summary>Name of {username} in Plex</summary>
              <ActionForm action={playsAsAction} submit="Save">
                <p>Whose plays count in this account's year.</p>
                <input type="hidden" name="id" value={id} />
                <label>Plays as <select name="name" defaultValue={chosen.get(id) ?? ''} key={chosen.get(id) ?? ''}>
                  <option value="">Nobody yet</option>
                  {names.map((name) => <option key={name}>{name}</option>)}
                </select></label>
              </ActionForm>
            </details>
            {role === 'requester' && (
              <>
                <ul>
                  {sharedAccounts(id).map(({ app, says }) => <li key={app}>{app}: {says}</li>)}
                  <li>Plex: {plexInviteSays(id)}</li>
                </ul>
                <details>
                  <summary>Send {username} a Plex invite</summary>
                  <ActionForm action={plexInviteAction} submit="Send Plex invite">
                    <p>Invites this email into your Plex Home, with every library. They accept it on plex.tv with a Plex password of their own.</p>
                    <input type="hidden" name="id" value={id} />
                    <label>Email <input name="email" type="email" autoComplete="off" maxLength={254} required /></label>
                  </ActionForm>
                </details>
                <details>
                  <summary>Reset password for {username}</summary>
                  <ActionForm action={resetAction} submit="Reset password">
                    <p>Also sets it in Audiobookshelf and Kavita where Arrmy made the account, and makes the ones not made yet. An account that already existed there is left alone.</p>
                    <input type="hidden" name="id" value={id} />
                    <label>New password <input name="password" type="password" autoComplete="new-password" minLength={10} maxLength={200} required /></label>
                  </ActionForm>
                </details>
                <details>
                  <summary>Delete {username}</summary>
                  <ActionForm action={deleteAction} submit="Delete this account">
                    <p>Also removes the Audiobookshelf and Kavita accounts Arrmy made. One that already existed there stays, and so does their place in your Plex Home.</p>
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
        <p>Also makes an Audiobookshelf and a Kavita account with this username and password. With an email, also invites them into your Plex Home; they accept on plex.tv with a Plex password of their own.</p>
        <label>Username <input name="username" autoComplete="off" autoCapitalize="none" spellCheck={false} minLength={2} maxLength={32} required /></label>
        <label>Password <input name="password" type="password" autoComplete="new-password" minLength={10} maxLength={200} required /></label>
        <label>Email for Plex (optional) <input name="email" type="email" autoComplete="off" maxLength={254} /></label>
      </ActionForm>
    </section>
  )
}
