import Link from 'next/link'
import { shown } from '../../lib/img.ts'
import { couldGoList } from '../../lib/requests/index.ts'
import { LEAVING_NOTICE, listedSince } from '../../lib/requests/rules.ts'
import { ActionForm } from '../sign-in/ActionForm.tsx'
import { keepAction } from './actions.ts'
import { leavingViewer } from './viewer.ts'

export const metadata = { title: 'Leaving soon · Arrmy' }

const DAY = 86_400_000

export default async function Leaving() {
  await leavingViewer()
  const now = Date.now()
  const titles = await couldGoList(now).catch(() => null)
  return (
    <main id="content" tabIndex={-1}>
      <h1 className="page-h">Leaving soon</h1>
      <div className="days">
        <p className="in">Nobody has played these for 6 months, so they may be removed to make room. Keep one and it stays for another 6 months.</p>
        {titles === null && <p className="alert">The list could not be read. Try again in a minute.</p>}
        {titles?.length === 0 && <p className="in">Nothing is leaving.</p>}
        <ul>
          {titles?.map((t) => {
            const left = Math.ceil((listedSince(t) + LEAVING_NOTICE - now) / DAY)
            return (
              <li key={t.id} className="due">
                {t.poster ? <img src={shown(t.poster, 'thumb')!} alt="" loading="lazy" decoding="async" /> : <span />}
                <div>
                  <h3><Link href={`/requests/${t.id}`}>{t.title}{t.year ? ` (${t.year})` : ''}</Link></h3>
                  <p>{left > 0 ? `May be removed in ${left} day${left === 1 ? '' : 's'}` : 'May be removed any day now'}</p>
                  <ActionForm action={keepAction} submit="Keep">
                    <input type="hidden" name="id" value={t.id} />
                  </ActionForm>
                </div>
              </li>
            )
          })}
        </ul>
      </div>
    </main>
  )
}
