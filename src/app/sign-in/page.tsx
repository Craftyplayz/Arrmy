import { redirect } from 'next/navigation'
import { currentAccount } from '../../lib/auth/session.ts'
import { db } from '../../lib/db.ts'
import { shown } from '../../lib/img.ts'
import { ActionForm } from './ActionForm.tsx'
import { signInAction } from './actions.ts'

export const metadata = { title: 'Sign in · Arrmy' }

const WALL = 45, ENOUGH = 10

export default async function SignIn() {
  if (await currentAccount()) redirect('/')
  // the wall is a random pick of what is Available, never a Request still in progress; with too few posters there is none
  // only the posters: anyone can load this page, so it does not build every Request
  const rows = db().prepare("SELECT poster FROM requests WHERE available_at IS NOT NULL AND media_type NOT IN ('manga', 'comic') ORDER BY requested_at DESC, id DESC").all() as { poster: string | null }[]
  const available = rows.map((r) => shown(r.poster, 'poster', true)).filter((p): p is string => Boolean(p))
  const posters = [...new Set(available)].sort(() => Math.random() - 0.5).slice(0, WALL)
  return (
    <div className="gate">
      {posters.length >= ENOUGH && (
        <div className="wall" aria-hidden="true">
          {Array.from({ length: WALL }, (_, i) => <img key={i} src={posters[i % posters.length]} alt="" />)}
        </div>
      )}
      <main id="content" tabIndex={-1}>
        <h1 className="sr">Sign in</h1>
        <p className="mark">Arrmy</p>
        <ActionForm button="btn go" action={signInAction} submit="Sign in">
          <label htmlFor="username">Username</label>
          <input id="username" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required />
          <label htmlFor="password">Password</label>
          <input id="password" name="password" type="password" autoComplete="current-password" required />
        </ActionForm>
      </main>
    </div>
  )
}
