import type { ReactNode } from 'react'
import { currentAccount } from '../lib/auth/session.ts'
import { signOutAction } from './sign-in/actions.ts'

export const metadata = { title: 'Arrmy' }

export default async function RootLayout({ children }: { children: ReactNode }) {
  const account = await currentAccount()
  return (
    <html lang="en">
      <body>
        {account && (
          <header>
            <p>Signed in as {account.username}</p>
            <form action={signOutAction}><button>Sign out</button></form>
          </header>
        )}
        {children}
      </body>
    </html>
  )
}
