import { Suspense } from 'react'
import { requestRow } from '../../lib/requests/store.ts'
import { subtitlesOf } from '../../lib/requests/subtitles.ts'
import { ActionForm } from '../sign-in/ActionForm.tsx'
import { askSubtitlesAction } from './subtitle-actions.ts'

async function Read({ id, type, appId }: { id: number; type: 'movie' | 'tv'; appId: number }) {
  const found = await subtitlesOf(type, appId).catch((error) => {
    console.error(`[subtitles] ${(error as Error).message}`)
    return null
  })
  if (!found) return <p className="note">The subtitles cannot be listed right now. Try again in a few minutes.</p>
  if (found.have === null) return null
  return (
    <section className="block" aria-labelledby="subtitles">
      <h2 id="subtitles">Subtitles</h2>
      <p>{found.have || 'None yet.'}</p>
      <ActionForm action={askSubtitlesAction} submit="Ask" className="new">
        <input type="hidden" name="id" value={id} />
        <label htmlFor="subtitle-language">Ask for subtitles in</label>
        <select id="subtitle-language" name="language" required defaultValue="" className="btn">
          <option value="" disabled>Choose a language</option>
          {found.languages.map((l) => <option key={l.code2} value={l.code2}>{l.name}</option>)}
        </select>
      </ActionForm>
    </section>
  )
}

/** For a Movie or TV Request. Nothing until Radarr or Sonarr has the title, and Bazarr with it. */
export function Subtitles({ id }: { id: number }) {
  const r = requestRow(id)
  if (!r || r.app_id === null || (r.media_type !== 'movie' && r.media_type !== 'tv')) return null
  return <Suspense><Read id={id} type={r.media_type} appId={r.app_id} /></Suspense>
}
