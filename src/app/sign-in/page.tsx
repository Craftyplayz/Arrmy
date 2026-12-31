import { redirect } from 'next/navigation'
import { currentAccount } from '../../lib/auth/session.ts'
import { ActionForm } from './ActionForm.tsx'
import { signInAction } from './actions.ts'

export const metadata = { title: 'Sign in · Arrmy' }

export default async function SignIn() {
  if (await currentAccount()) redirect('/')
  return (
    <main>
      <h1>Sign in</h1>
      <ActionForm action={signInAction} submit="Sign in">
        <label>Username <input name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required /></label>
        <label>Password <input name="password" type="password" autoComplete="current-password" required /></label>
      </ActionForm>
    </main>
  )
}
