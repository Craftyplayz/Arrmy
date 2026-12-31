import { requireAccount } from '../lib/auth/session.ts'

export default async function Home() {
  await requireAccount()
  return (
    <main>
      <h1>Arrmy</h1>
      <p>Being rebuilt.</p>
    </main>
  )
}
