'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'

const ICONS = {
  Search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></>,
  Discover: <><circle cx="12" cy="12" r="9" /><path d="m15.5 8.5-2 5-5 2 2-5z" /></>,
  Upcoming: <><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M4 10h16M8 3v4M16 3v4" /></>,
  Requests: <path d="M4 6h16M4 12h16M4 18h10" />,
  Admin: <><path d="M4 7h9M19 7h1M4 17h1M11 17h9" /><circle cx="16" cy="7" r="2.5" /><circle cx="8" cy="17" r="2.5" /></>,
  Account: <><circle cx="12" cy="8" r="4" /><path d="M5 20c0-3.5 3-5.5 7-5.5s7 2 7 5.5" /></>,
}

/** The main links: a row in the top bar on laptops, a tab bar at the bottom on phones. */
export function Nav({ admin }: { admin: boolean }) {
  const path = usePathname()
  const links = [['/', 'Search'], ['/discover', 'Discover'], ['/upcoming', 'Upcoming'], ['/requests', 'Requests'], ...(admin ? [['/admin', 'Admin']] : []), ['/account', 'Account']] as [string, keyof typeof ICONS][]
  // a title page belongs to Search
  const current = (href: string) => (href === '/' ? path === '/' || path.startsWith('/title') : path.startsWith(href))
  return (
    <nav className="nav" aria-label="Main">
      {links.map(([href, name]) => (
        <Link key={href} href={href} aria-current={current(href) ? 'page' : undefined}>
          <svg viewBox="0 0 24 24" aria-hidden="true">{ICONS[name]}</svg>{name}
        </Link>
      ))}
    </nav>
  )
}
