import type { ReactNode } from 'react'
import { listAccounts, playNames } from '../../../lib/accounts.ts'
import { requireAdmin } from '../../../lib/auth/session.ts'
import { sharedAccounts } from '../../../lib/shared-accounts/index.ts'
import { plexInviteSays } from '../../../lib/shared-accounts/plex.ts'
import { ActionForm } from '../../sign-in/ActionForm.tsx'
import { createAction, deleteAction, playsAsAction, plexInviteAction, resetAction } from './actions.ts'

/** A button and the forms it opens over the page. The browser's own popover: it closes on Escape or a click beside it, without a script. */
const Menu = ({ id, button, label, title, children }: { id: string; button: string; label?: string; title: string; children: ReactNode }) => (
  <>
    <button className="btn" type="button" popoverTarget={id} aria-label={label}>{button}</button>
    <div id={id} popover="auto" className="menu">
      <div className="menu-in people">
        <div className="menu-h"><h3>{title}</h3><button className="btn" type="button" popoverTarget={id} popoverTargetAction="hide">Close</button></div>
        {children}
      </div>
    </div>
  </>
)

/** Every account as a row of a table; what can be done to one is behind its Manage button. Admin only. */
export async function AccountsPanel() {
  await requireAdmin()
  const { names, chosen } = await playNames()
  const accounts = listAccounts().map((account) => ({ ...account, shared: account.role === 'requester' ? sharedAccounts(account.id) : [] }))
  const apps = accounts.find((a) => a.shared.length)?.shared.map((s) => s.app) ?? []
  return (
    <section id="accounts" aria-labelledby="accounts-h">
      <div className="sec-h">
        <h2 id="accounts-h">Accounts</h2>
        <Menu id="new-requester" button="New Requester" title="New Requester">
          <ActionForm action={createAction} submit="Create account">
            <p>Also makes an Audiobookshelf and a Kavita account with this username and password. With an email, also invites them into your Plex Home; they accept on plex.tv with a Plex password of their own.</p>
            <label>Username <input name="username" autoComplete="off" autoCapitalize="none" spellCheck={false} minLength={2} maxLength={32} required /></label>
            <label>Password <input name="password" type="password" autoComplete="new-password" minLength={10} maxLength={200} required /></label>
            <label>Email for Plex (optional) <input name="email" type="email" autoComplete="off" maxLength={254} /></label>
          </ActionForm>
        </Menu>
      </div>
      <div className="scroll" tabIndex={0} role="region" aria-label="Accounts">
        <table>
          <thead>
            <tr>
              <th scope="col">Account</th><th scope="col">Plays as</th>
              {apps.map((app) => <th key={app} scope="col">{app}</th>)}
              <th scope="col">Plex invite</th><th scope="col"><span className="sr">Manage</span></th>
            </tr>
          </thead>
          <tbody>
            {accounts.map(({ id, username, role, shared }) => (
              <tr key={id}>
                <th scope="row">{username} <span className="flag">{role === 'admin' ? 'Admin' : 'Requester'}</span></th>
                <td>{chosen.get(id) ?? 'Nobody yet'}</td>
                {apps.map((app) => <td key={app}>{shared.find((s) => s.app === app)?.says}</td>)}
                <td>{role === 'requester' && plexInviteSays(id)}</td>
                <td>
                  <Menu id={`manage-${id}`} button="Manage" label={`Manage ${username}`} title={username}>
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
                        <details>
                          <summary>Plex invite</summary>
                          <ActionForm action={plexInviteAction} submit="Send Plex invite">
                            <p>Invites this email into your Plex Home, with every library. They accept it on plex.tv with a Plex password of their own.</p>
                            <input type="hidden" name="id" value={id} />
                            <label>Email <input name="email" type="email" autoComplete="off" maxLength={254} required /></label>
                          </ActionForm>
                        </details>
                        <details>
                          <summary>Reset password</summary>
                          <ActionForm action={resetAction} submit="Reset password">
                            <p>Also sets it in Audiobookshelf and Kavita where Arrmy made the account, and makes the ones not made yet. An account that already existed there is left alone.</p>
                            <input type="hidden" name="id" value={id} />
                            <label>New password <input name="password" type="password" autoComplete="new-password" minLength={10} maxLength={200} required /></label>
                          </ActionForm>
                        </details>
                        <details>
                          <summary className="delete">Delete</summary>
                          <ActionForm action={deleteAction} submit="Delete this account" button="btn danger">
                            <p>Also removes the Audiobookshelf and Kavita accounts Arrmy made. One that already existed there stays, and so does their place in your Plex Home.</p>
                            <input type="hidden" name="id" value={id} />
                          </ActionForm>
                        </details>
                      </>
                    )}
                  </Menu>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
