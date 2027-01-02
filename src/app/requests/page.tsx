import { requireAccount } from '../../lib/auth/session.ts'
import { requestList } from './list.ts'
import { RequestsTable } from './live.tsx'

export const metadata = { title: 'Requests · Arrmy' }

export default async function Requests() {
  const account = await requireAccount()
  return (
    <main id="content" tabIndex={-1}>
      <h1 className="page-h">Requests</h1>
      <RequestsTable initial={requestList(account)} me={account.username} admin={account.role === 'admin'} />
    </main>
  )
}
