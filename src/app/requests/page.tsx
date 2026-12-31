import { requireAccount } from '../../lib/auth/session.ts'
import { listRequests } from '../../lib/requests/index.ts'
import { RequestsTable } from './live.tsx'
import { safeRequest } from './view.ts'

export const metadata = { title: 'Requests · Arrmy' }

export default async function Requests() {
  await requireAccount()
  return (
    <main>
      <h1>Requests</h1>
      <RequestsTable initial={listRequests().map(safeRequest)} />
    </main>
  )
}
