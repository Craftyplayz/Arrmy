'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'

const ICONS = {
  Search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></>,
  Requests: <path d="M4 6h16M4 12h16M4 18h10" />,
  Admin: <><path d="M4 7h9M19 7h1M4 17h1M11 17h9" /><circle cx="16" cy="7" r="2.5" /><circle cx="8" cy="17" r="2.5" /></>,
}

/** The main links: a row in the top bar on laptops, a tab bar at the bottom on phones. */
export function Nav({ admin }: { admin: boolean }) {
  const path = usePathname()
  const links = [['/', 'Search'], ['/requests', 'Requests'], ...(admin ? [['/admin', 'Admin']] : [])] as [string, keyof typeof ICONS][]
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
