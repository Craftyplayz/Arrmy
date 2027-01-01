import Link from 'next/link'
import { requireAdmin } from '../../../lib/auth/session.ts'
import { shown } from '../../../lib/img.ts'
import { allowed } from '../../../lib/imgrules.ts'
import { lackingBooks, lookUp } from '../../../lib/requests/shelf.ts'
import { ActionForm } from '../../sign-in/ActionForm.tsx'
import { positiveId } from '../../requests/view.ts'
import { setChaptersAction, setCoverAction } from './actions.ts'

export const metadata = { title: 'Audiobooks · Arrmy' }

const TITLES_SHOWN = 5
const failed = (error: unknown) => (error as Error).message

async function Found({ id }: { id: number }) {
  const found = await lookUp(id).catch(failed)
  if (typeof found === 'string') return <p className="alert" role="alert">{found}</p>
  const { missing, covers, found: chapters, asin, title } = found
  return (
    <>
      {missing.cover && (covers.length ? (
        <ul className="lines">
          {covers.map((url, i) => (
            <li key={url}>
              {allowed(url) ? <img src={shown(url)!} alt={`Cover ${i + 1} found for ${title}`} width={160} /> : <a href={url} rel="noreferrer">Cover {i + 1} found for {title}</a>}
              <ActionForm action={setCoverAction} submit="Set this cover">
                <input type="hidden" name="book" value={id} />
                <input type="hidden" name="url" value={url} />
              </ActionForm>
            </li>
          ))}
        </ul>
      ) : <p className="muted">No cover was found.</p>)}
      {missing.chapters && (chapters ? (
        <>
          <p className="in">{chapters.length} chapters found: {chapters.slice(0, TITLES_SHOWN).map((c) => c.title).join(', ')}{chapters.length > TITLES_SHOWN && ', ...'}</p>
          <ActionForm action={setChaptersAction} submit="Set these chapters">
            <input type="hidden" name="book" value={id} />
          </ActionForm>
        </>
      ) : <p className="muted">{asin ? 'No chapters that match the length of this file were found.' : 'No chapters can be looked up: Audiobookshelf has no ASIN for this book.'}</p>)}
      {!missing.cover && !missing.chapters && <p className="muted">This book now has a cover and chapters.</p>}
    </>
  )
}

export default async function Audiobooks({ searchParams }: { searchParams: Promise<{ book?: string }> }) {
  await requireAdmin()
  const asked = positiveId((await searchParams).book)
  const books = await lackingBooks().catch(failed)
  return (
    <main id="content" tabIndex={-1} className="compact">
      <div className="page">
        <h1>Audiobooks missing a cover or chapters</h1>
        <p className="in"><Link href="/admin">Back to Admin</Link></p>
        {typeof books === 'string' ? <p className="alert" role="alert">{books}</p> : books.length ? (
          <ul className="lines">
            {books.map((b) => (
              <li key={b.id}>
                <b><Link href={`/requests/${b.request_id}`}>{b.title}</Link></b>{b.author && ` by ${b.author}`}: no {[b.cover && 'cover', b.chapters && 'chapters'].filter(Boolean).join(', no ')}
                {b.id === asked ? <Found id={b.id} /> : <> <Link href={`/admin/audiobooks?book=${b.id}`} aria-label={`Look up ${b.title}`}>Look up</Link></>}
              </li>
            ))}
          </ul>
        ) : <p className="muted">Every audiobook that was requested has a cover and chapters.</p>}
      </div>
    </main>
  )
}
