import { Fragment } from 'react'
import { listAccounts, playNames } from '../../../lib/accounts.ts'
import { requireAdmin } from '../../../lib/auth/session.ts'
import { sharedAccounts } from '../../../lib/shared-accounts/index.ts'
import { plexInviteSays } from '../../../lib/shared-accounts/plex.ts'
import { ActionForm } from '../../sign-in/ActionForm.tsx'
import { createAction, deleteAction, playsAsAction, plexInviteAction, resetAction } from './actions.ts'

export async function AccountsPanel() {
  await requireAdmin()
  const { names, chosen } = await playNames()
  return (
    <section>
      <h2>Accounts</h2>
      <ul className="accounts">
        {listAccounts().map(({ id, username, role }) => (
          <li key={id}>
            <div className="account-head">
              <h3>{username}</h3>
              <span className="flag">{role === 'admin' ? 'Admin' : 'Requester'}</span>
            </div>
            <ActionForm action={playsAsAction} submit="Save" className="plays-as">
              <input type="hidden" name="id" value={id} />
              <label>Plays as <select name="name" defaultValue={chosen.get(id) ?? ''} key={chosen.get(id) ?? ''}>
                <option value="">Nobody yet</option>
                {names.map((name) => <option key={name}>{name}</option>)}
              </select></label>
            </ActionForm>
            <p className="muted">Their name in Plex: whose plays count in this account's year.</p>
            {role === 'requester' && (
              <>
                <dl className="kv">
                  {sharedAccounts(id).map(({ app, says }) => <Fragment key={app}><dt>{app}</dt><dd>{says}</dd></Fragment>)}
                  <dt>Plex invite</dt><dd>{plexInviteSays(id)}</dd>
                </dl>
                <details>
                  <summary aria-label={`Plex invite for ${username}`}>Plex invite</summary>
                  <ActionForm action={plexInviteAction} submit="Send Plex invite">
                    <p>Invites this email into your Plex Home, with every library. They accept it on plex.tv with a Plex password of their own.</p>
                    <input type="hidden" name="id" value={id} />
                    <label>Email <input name="email" type="email" autoComplete="off" maxLength={254} required /></label>
                  </ActionForm>
                </details>
                <details>
                  <summary aria-label={`Reset password for ${username}`}>Reset password</summary>
                  <ActionForm action={resetAction} submit="Reset password">
                    <p>Also sets it in Audiobookshelf and Kavita where Arrmy made the account, and makes the ones not made yet. An account that already existed there is left alone.</p>
                    <input type="hidden" name="id" value={id} />
                    <label>New password <input name="password" type="password" autoComplete="new-password" minLength={10} maxLength={200} required /></label>
                  </ActionForm>
                </details>
                <details>
                  <summary className="delete" aria-label={`Delete ${username}`}>Delete</summary>
                  <ActionForm action={deleteAction} submit="Delete this account" button="btn danger">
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
