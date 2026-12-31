'use client'

/** Ticks or clears every box of the fieldset it sits in. */
export function AllNone() {
  const set = (on: boolean) => (e: React.MouseEvent<HTMLButtonElement>) =>
    e.currentTarget.closest('fieldset')!.querySelectorAll<HTMLInputElement>('input[type=checkbox]:not(:disabled)').forEach((box) => { box.checked = on })
  return (
    <div className="pick">
      <button className="btn" type="button" onClick={set(true)}>All</button>
      <button className="btn" type="button" onClick={set(false)}>None</button>
    </div>
  )
}
