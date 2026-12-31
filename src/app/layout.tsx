import './globals.css'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { currentAccount } from '../lib/auth/session.ts'
import { Nav } from './Nav.tsx'
import { signOutAction } from './sign-in/actions.ts'

export const metadata = { title: 'Arrmy', appleWebApp: { capable: true, title: 'Arrmy', statusBarStyle: 'black' as const } }
export const viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#0a0a0b' }

export default async function RootLayout({ children }: { children: ReactNode }) {
  const account = await currentAccount()
  return (
    <html lang="en-GB">
      <body>
        <a className="skip" href="#content">Skip to content</a>
        {account && (
          <header className="top">
            <Link className="mark" href="/">Arrmy</Link>
            <Nav admin={account.role === 'admin'} />
            <form className="me" action={signOutAction}>
              <span><span className="long">Signed in as </span>{account.username}</span>
              <button>Sign out</button>
            </form>
          </header>
        )}
        {children}
      </body>
    </html>
  )
}
