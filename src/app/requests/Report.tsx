import { CHOICES } from '../../lib/requests/reportrules.ts'
import { ActionForm } from '../sign-in/ActionForm.tsx'
import { reportAction } from './report-actions.ts'

/** For an Available movie or show, to any account. Fixed choices and numbers only. */
export function Report({ id, tv }: { id: number; tv: boolean }) {
  return (
    <details className="report">
      <summary>Report a fault</summary>
      <ActionForm action={reportAction} submit="Send report">
        <input type="hidden" name="id" value={id} />
        <fieldset>
          <legend>What is wrong?</legend>
          {Object.entries(CHOICES).map(([value, words]) => (
            <label key={value} className="tick"><input type="radio" name="choice" value={value} required />{words}</label>
          ))}
        </fieldset>
        {tv && (
          <p className="episode">
            <label>Season <input type="number" name="season" min={1} max={9999} required /></label>
            <label>Episode <input type="number" name="episode" min={1} max={9999} required /></label>
          </p>
        )}
      </ActionForm>
    </details>
  )
}
