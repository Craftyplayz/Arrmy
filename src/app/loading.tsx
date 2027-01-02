/** Shown the moment a link is pressed, while the page asks the apps for what it shows: without it the old page stayed, as if nothing had been pressed. */
export default function Loading() {
  return (
    <main id="content" tabIndex={-1}>
      <p className="said" role="status">Loading…</p>
    </main>
  )
}
