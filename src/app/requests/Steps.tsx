import type { LogStep } from '../../lib/requests/index.ts'
import { duration, facts, type Found, type Sample, size, when } from './view.ts'

const Time = ({ at }: { at: string }) => <time dateTime={at}>{when(at)}</time>

const Times = ({ step }: { step: LogStep }) => (
  <p className="times">
    <Time at={step.startedAt} />
    {step.endedAt ? <> to <Time at={step.endedAt} /> ({duration(step.durationMs ?? 0)})</> : ', still going'}
  </p>
)

/** Labels and times only: what a Requester sees. */
export const Steps = ({ steps }: { steps: LogStep[] }) => (
  <ol className="steps">
    {steps.map((step) => (
      <li key={step.id} data-kind={step.kind}>
        <p>{step.label}</p>
        <Times step={step} />
      </li>
    ))}
  </ol>
)

/** The whole Request Log. Admin only. */
export const FullLog = ({ steps }: { steps: LogStep[] }) => (
  <ol className="steps">
    {steps.map((step) => {
      const releases = (step.detail?.releases ?? []) as Found[], samples = (step.detail?.samples ?? []) as Sample[]
      return (
        <li key={step.id} data-kind={step.kind}>
          <h3>{step.label}</h3>
          <Times step={step} />
          <dl>
            {facts(step.detail).map(([name, text]) => <div key={name}><dt>{name}</dt><dd>{text}</dd></div>)}
          </dl>
          {releases.length > 0 && (
            <details className="releases">
              <summary>{releases.length} releases found</summary>
              <table>
                <thead>
                  <tr>{['Release', 'Indexer', 'Size', 'Quality', 'Languages', 'Seeders', 'Turned down because'].map((h) => <th key={h} scope="col">{h}</th>)}</tr>
                </thead>
                <tbody>
                  {releases.map((r, i) => (
                    <tr key={i}>
                      <th scope="row">{r.name}</th><td>{r.indexer}</td><td>{size(r.size)}</td><td>{r.quality}</td><td>{r.languages.join(', ')}</td>
                      <td>{r.seeders ?? 'unknown'}</td><td>{r.turnedDown.join('; ') || 'Acceptable'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          )}
          {samples.length > 0 && (
            <details className="samples">
              <summary>Speed and seeders</summary>
              <table>
                <thead><tr><th scope="col">Time</th><th scope="col">Speed</th><th scope="col">Seeders</th><th scope="col">Peers</th></tr></thead>
                <tbody>
                  {samples.map((s) => (
                    <tr key={s.at}>
                      <th scope="row"><Time at={new Date(s.at).toISOString()} /></th><td>{size(s.speed)}/s</td><td>{s.seeders}</td><td>{s.peers}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          )}
        </li>
      )
    })}
  </ol>
)
