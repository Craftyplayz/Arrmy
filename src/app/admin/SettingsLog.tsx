import { requireAdmin } from '../../lib/auth/session.ts'
import { settingsChanges } from '../../lib/settingslog/index.ts'
import { when } from '../requests/view.ts'

const SHOWN = 200
const LONG = 120

const Value = ({ value }: { value: string | null }) => {
  if (value === null || value.length <= LONG) return <td>{value}</td>
  return <td><details><summary>{value.slice(0, LONG)}…</summary>{value}</details></td>
}

/** Admin only. */
export async function SettingsLog() {
  await requireAdmin()
  const changes = settingsChanges(SHOWN)
  return (
    <section aria-labelledby="settings-changes">
      <h2 id="settings-changes">Settings changes</h2>
      {changes.length ? (
        <table className="settings-changes">
          <thead><tr><th scope="col">When</th><th scope="col">App</th><th scope="col">Setting</th><th scope="col">From</th><th scope="col">To</th></tr></thead>
          <tbody>
            {changes.map((c, i) => {
              const at = new Date(c.at).toISOString()
              return (
                <tr key={i}>
                  <td><time dateTime={at}>{when(at)}</time></td><td>{c.app}</td><td>{c.path}</td>
                  <Value value={c.old} /><Value value={c.new} />
                </tr>
              )
            })}
          </tbody>
        </table>
      ) : <p>No app's settings have changed.</p>}
    </section>
  )
}
