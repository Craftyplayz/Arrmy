import { ActionForm } from '../sign-in/ActionForm.tsx'
import { requestAction } from './actions.ts'
import { seasonChoices, seasonName } from './view.ts'

/** A movie's Request button, or a show's seasons: all of them for a new Request, the rest for one that exists. */
export function RequestForm({ mediaType, id, title, seasons, requested }: {
  mediaType: 'movie' | 'tv'; id: number; title: string; seasons: number[] | null; requested: number[] | null
}) {
  const choices = seasonChoices(seasons ?? [], requested)
  if (mediaType === 'tv' && !choices.open.length) return null
  return (
    <ActionForm action={requestAction} submit={requested ? 'Add seasons' : 'Request'}>
      <input type="hidden" name="mediaType" value={mediaType} />
      <input type="hidden" name="id" value={id} />
      {mediaType === 'tv' && (
        <fieldset className="seasons">
          <legend>{requested ? 'More seasons of' : 'Seasons of'} {title}</legend>
          {choices.open.map(({ season, ticked }) => (
            <label key={season}><input type="checkbox" name="season" value={season} defaultChecked={ticked} /> {seasonName(season)}</label>
          ))}
        </fieldset>
      )}
    </ActionForm>
  )
}
