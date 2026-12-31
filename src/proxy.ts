import { type NextRequest, NextResponse } from 'next/server'
import { isPublicPath } from './lib/auth/rules.ts'

// Only a convenience: it sees that a cookie is there, not that it is valid. The real check is
// requireAccount, requireAdmin or accountOrRefusal in every page, action and route.
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl
  if (isPublicPath(pathname) || request.cookies.has('arrmy_session')) return NextResponse.next()
  if (pathname.startsWith('/api/')) return NextResponse.json({ error: 'Not signed in' }, { status: 401 })
  const url = request.nextUrl.clone()
  url.pathname = '/sign-in'
  url.search = ''
  return NextResponse.redirect(url, 303)
}
