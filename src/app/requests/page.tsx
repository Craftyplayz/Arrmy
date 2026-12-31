import { requireAccount } from '../../lib/auth/session.ts'
import { shown } from '../../lib/img.ts'
import { listRequests } from '../../lib/requests/index.ts'
import { RequestsTable } from './live.tsx'
import { requestFor } from './view.ts'

export const metadata = { title: 'Requests · Arrmy' }

export default async function Requests() {
  const account = await requireAccount()
  return (
    <main id="content" tabIndex={-1}>
      <h1 className="page-h">Requests</h1>
      <RequestsTable initial={listRequests().map(requestFor(account.role === 'admin')).map((r) => ({ ...r, poster: shown(r.poster) }))} />
    </main>
  )
}
