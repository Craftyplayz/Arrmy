import type { ReactNode } from 'react'
import type { ChoosableAlbum, groupFor } from '../../lib/requests/index.ts'
import type { BookMedia, MediaType, Scope } from '../../lib/requests/rules.ts'
import { ActionForm } from '../sign-in/ActionForm.tsx'
import { requestAction } from './actions.ts'
import { AllNone } from './AllNone.tsx'
import { Seasons, SeasonsMenu } from './Seasons.tsx'
import { seasonChoices } from './view.ts'

/** The books of a series or author that are not requested yet. */
export function BookForm({ mediaType, scope, id, group, narrators }: {
  mediaType: BookMedia; scope: Scope; id: number; group: NonNullable<Awaited<ReturnType<typeof groupFor>>>
  /** Those to choose from, by workId. */
  narrators?: Record<number, string[]>
}) {
  const requested = new Set(group.requested), open = group.books.filter((b) => !requested.has(b.workId))
  if (!open.length) return <p className="note">{group.books.length ? 'Every book on this list is requested.' : 'No books to request were found.'}</p>
  return (
    <ActionForm className="block" button="btn go" action={requestAction} submit={group.requestId ? 'Add books' : 'Request'}>
      <input type="hidden" name="mediaType" value={mediaType} />
      <input type="hidden" name="scope" value={scope} />
      {narrators && <input type="hidden" name="choosing" value="yes" />}
      <input type="hidden" name="id" value={id} />
      <fieldset>
        <legend>{group.requestId ? 'More books' : 'Books'}: {group.title}</legend>
        {open.length > 2 && <AllNone />}
        <div className="seasons">
          {open.map((b) => (
            <div key={b.workId}>
              <label>
                <input type="checkbox" name="book" value={b.workId} defaultChecked={b.ticked} />
                {b.position !== null && `${b.position}. `}{b.title}{b.releasesOn ? ' (not released yet)' : b.year ? ` (${b.year})` : ''}
              </label>
              {!!narrators?.[b.workId]?.length && (
                <select className="btn" name={`narrator-${b.workId}`} aria-label={`Narrator of ${b.title}`} style={{ width: '100%' }}>
                  <option value="">Any narrator</option>
                  {narrators[b.workId]!.map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              )}
            </div>
          ))}
        </div>
      </fieldset>
    </ActionForm>
  )
}

/** One audiobook with a narrator of choice. */
export function NarratorForm({ id, title, narrators }: { id: number; title: string; narrators: string[] }) {
  return (
    <ActionForm className="block" button="btn go" action={requestAction} submit="Request">
      <input type="hidden" name="mediaType" value="audiobook" />
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="choosing" value="yes" />
      <fieldset>
        <legend>Narrator of {title}</legend>
        <div className="seasons">
          {['', ...narrators].map((n) => <label key={n}><input type="radio" name={`narrator-${id}`} value={n} defaultChecked={!n} />{n || 'Any narrator'}</label>)}
        </div>
      </fieldset>
    </ActionForm>
  )
}

/** An artist's albums and EPs. Only the one that was searched for is ticked, since a discography can be huge. */
export function AlbumForm({ id, name, albums, requested, asked }: {
  id: string; name: string; albums: ChoosableAlbum[]
  /** The artist has a Request already. */
  requested: boolean
  asked: string | null
}) {
  if (!albums.length) return <p className="note">{requested ? 'There are no more albums to request.' : 'No albums to request were found.'}</p>
  const open = albums.filter((a) => !a.available && !a.requested)
  const list = (
    <fieldset>
      <legend>{requested ? 'More albums of' : 'Albums of'} {name}</legend>
      {open.length > 2 && <AllNone />}
      <div className="seasons">
        {albums.map((a) => (
          <label key={a.mbid}>
            <input type="checkbox" name="album" value={a.mbid} defaultChecked={a.mbid === asked && !a.available && !a.requested} disabled={a.available || a.requested} />
            {a.title}{a.year ? ` (${a.year})` : ''}{a.available ? ', Available' : a.requested ? ', Requested' : a.releasesOn ? ', not released yet' : ''}
          </label>
        ))}
      </div>
    </fieldset>
  )
  if (!open.length) return <div className="block">{list}</div>
  return (
    <ActionForm className="block" button="btn go" action={requestAction} submit={requested ? 'Add albums' : 'Request'}>
      <input type="hidden" name="mediaType" value="music" />
      <input type="hidden" name="id" value={id} />
      {list}
    </ActionForm>
  )
}

/** A movie's or book's Request button, or a show's seasons: all of them for a new Request, the rest for one that exists. */
export function RequestForm({ mediaType, id, title, seasons, requested, term, follows }: {
  /** Of a show with a Request: new seasons are added to it by themselves. */
  follows?: boolean
  mediaType: MediaType; id: number; title: string; seasons: number[] | null; requested: number[] | null
  /** Of a podcast or manga: the search that found it, to look it up again. */
  term?: string
}) {
  const choices = seasonChoices(seasons ?? [], requested)
  if (mediaType === 'tv' && !choices.open.length) return null
  // a show's button opens a menu of its seasons; the Request is made by the button in it
  if (mediaType === 'tv') return (
    <div className="block">
      <SeasonsMenu button={requested ? 'Add seasons' : 'Request'} title={title}>
        <ActionForm button="btn go" action={requestAction} submit={requested ? 'Add seasons' : 'Request'}>
          <input type="hidden" name="mediaType" value={mediaType} />
          <input type="hidden" name="id" value={id} />
          <Seasons open={choices.open} requested={choices.requested} all={!requested} follows={follows} />
        </ActionForm>
      </SeasonsMenu>
    </div>
  )
  return (
    <ActionForm className="block" button="btn go" action={requestAction} submit="Request">
      <input type="hidden" name="mediaType" value={mediaType} />
      <input type="hidden" name="id" value={id} />
      {term !== undefined && <input type="hidden" name="term" value={term} />}
    </ActionForm>
  )
}
