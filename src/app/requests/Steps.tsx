import type { LogStep } from '../../lib/requests/index.ts'
import { duration, facts, type Found, type Sample, size, when } from './view.ts'

const Time = ({ at }: { at: string }) => <time dateTime={at}>{when(at)}</time>

const Scroll = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="scroll" tabIndex={0} role="region" aria-label={label}><table>{children}</table></div>
)

/** The whole Request Log, one line a step. Only the step still going is open. Admin only. */
export const FullLog = ({ steps }: { steps: LogStep[] }) => (
  <ol className="log">
    {steps.map((step) => {
      const releases = (step.detail?.releases ?? []) as Found[], samples = (step.detail?.samples ?? []) as Sample[]
      const details = facts(step.detail), live = !step.endedAt, failed = Boolean(step.detail?.failed)
      const line = (
        <>
          <b>{step.label}</b>
          {failed && <span className="bad">Failed</span>}
          {live && <span className="live-word">Still going</span>}
          <span className="time"><Time at={step.startedAt} />{step.endedAt && <> to <Time at={step.endedAt} /> ({duration(step.durationMs ?? 0)})</>}</span>
        </>
      )
      return (
        <li key={step.id} className={live ? 'live' : failed ? 'failed' : undefined} data-kind={step.kind}>
          {details.length || releases.length || samples.length ? (
            <details open={live}>
              <summary className="step">{line}</summary>
              <dl className="kv">{details.map(([name, text]) => <div key={name} style={{ display: 'contents' }}><dt>{name}</dt><dd>{text}</dd></div>)}</dl>
              {releases.length > 0 && (
                <details>
                  <summary>{releases.length} releases found</summary>
                  <Scroll label={`${releases.length} releases found`}>
                    <thead>
                      <tr>{['Release', 'Indexer', 'Size', 'Quality', 'Languages', 'Seeders', 'Turned down because'].map((h) => <th key={h} scope="col">{h}</th>)}</tr>
                    </thead>
                    <tbody>
                      {releases.map((r, i) => (
                        <tr key={i}>
                          <td className="wrap">{r.name}</td><td>{r.indexer}</td><td>{size(r.size)}</td><td>{r.quality}</td><td>{r.languages.join(', ')}</td>
                          <td>{r.seeders ?? 'unknown'}</td><td className="wrap">{r.turnedDown.join('; ') || 'Acceptable'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </Scroll>
                </details>
              )}
              {samples.length > 0 && (
                <details>
                  <summary>Speed and seeders</summary>
                  <Scroll label="Speed and seeders">
                    <thead><tr><th scope="col">Time</th><th scope="col">Speed</th><th scope="col">Seeders</th><th scope="col">Peers</th></tr></thead>
                    <tbody>
                      {samples.map((s) => (
                        <tr key={s.at}><td><Time at={new Date(s.at).toISOString()} /></td><td>{size(s.speed)}/s</td><td>{s.seeders}</td><td>{s.peers}</td></tr>
                      ))}
                    </tbody>
                  </Scroll>
                </details>
              )}
            </details>
          ) : <div className="step">{line}</div>}
        </li>
      )
    })}
  </ol>
)
