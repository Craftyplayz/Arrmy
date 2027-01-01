import Link from 'next/link'
import { requireAdmin } from '../../../lib/auth/session.ts'
import { dashboard } from '../../../lib/dashboard/index.ts'
import { clock, hours, PERIODS, type Period, periodOf, plural, speed, type Top } from '../../../lib/dashboard/rules.ts'
import { publicUrl } from '../../../lib/publicUrl.ts'
import { size, when } from '../../requests/view.ts'
import { Refresh } from './Refresh.tsx'

export const metadata = { title: 'Dashboard · Arrmy' }

const REFRESH = 10
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })
const used = (disk: { free: number; total: number }) => Math.round((1 - disk.free / disk.total) * 100)
const at = (ms: number) => when(new Date(ms).toISOString())

function Ranked({ name, rows, unit, square }: { name: string; rows: Top[]; unit: (t: Top) => [string, string]; square?: boolean }) {
  if (!rows.length) return null
  return (
    <div className="panel">
      <h2>{name}</h2>
      <ol className="rank">
        {rows.map((t) => {
          const [n, word] = unit(t)
          return (
            <li key={t.key}>
              {t.cover ? <img className={square ? 'cover' : 'poster'} src={t.cover} alt="" loading="lazy" /> : <span className={square ? 'cover' : 'poster'} />}
              <span><b>{t.title}</b><small>{[t.by, plural(t.people, 'person', 'people')].filter(Boolean).join('. ')}</small></span>
              <span className="n">{n}<small>{word}</small></span>
            </li>
          )
        })}
      </ol>
    </div>
  )
}

const Named = ({ name, rows }: { name: string; rows: [string, number][] }) => rows.length > 0 && (
  <div className="panel"><h2>{name}</h2><ol className="rank plain">{rows.map(([who, seconds]) => <li key={who}><b>{who}</b><span className="n">{hours(seconds)}</span></li>)}</ol></div>
)

const Share = ({ name, rows }: { name: string; rows: [string, number][] }) => {
  const total = rows.reduce((sum, [, n]) => sum + n, 0)
  return rows.length > 0 && (
    <>
      <p className="sub">{name}</p>
      <ul className="share">{rows.map(([word, n]) => <li key={word}>{word}<progress max={total} value={n} aria-label={word} /><span className="n">{n.toLocaleString('en-GB')}</span></li>)}</ul>
    </>
  )
}

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ period?: string | string[] }> }) {
  await requireAdmin()
  const period = periodOf((await searchParams).period), now = Date.now()
  const d = await dashboard(period, now)
  const doing = (what: string) => d.sessions.filter((s) => s.doing === what).length
  const played = d.today.watched + d.today.listened + d.today.read
  const media = d.library.disks.find((disk) => disk.name === 'data')
  const dl = d.downloads
  const dayMost = Math.max(1, ...d.charts.days.map((x) => x.watched + x.listened + x.read)), hourMost = Math.max(1, ...d.charts.hours)
  const weekMost = Math.max(1, ...d.charts.weekdays), speedMost = Math.max(1, dl?.downLimit ?? 0, ...(dl?.history ?? []))
  const busiest = d.charts.days.reduce((a, b) => (b.watched + b.listened + b.read > a.watched + a.listened + a.read ? b : a), d.charts.days[0]!)
  const anyPlays = d.charts.hours.some(Boolean) || d.charts.days.some((x) => x.watched + x.listened + x.read > 0)
  const nook = publicUrl('reading')
  return (
    <main id="content" tabIndex={-1} className="compact">
      <Refresh seconds={REFRESH} />
      <div className="page wide">
        <div className="dhead">
          <h1>Dashboard</h1>
          <Link href="/admin">Back to Admin</Link>
          <time dateTime={new Date(now).toISOString()}>Updated {at(now)}. Refreshes every {REFRESH} seconds.</time>
        </div>
        {d.notices.map((notice) => <p key={notice} className="alert" role="alert">{notice}</p>)}

        <div className="stats">
          <a className="stat" href="#now">
            <b>{d.sessions.length}</b>Active now
            <small>{d.sessions.length ? [[doing('watching'), 'watching'], [doing('listening'), 'listening'], [doing('reading'), 'reading']].filter(([n]) => n).map(([n, word]) => `${n} ${word}`).join(', ') : 'Nobody is watching, listening or reading'}</small>
          </a>
          {dl && (
            <a className="stat" href="#downloads">
              <b>{speed(dl.down).split(' ')[0]} <i>{speed(dl.down).split(' ')[1]}</i></b>Download speed
              {dl.downLimit > 0 ? <progress max={dl.downLimit} value={Math.min(dl.down, dl.downLimit)} aria-label="Download speed against the limit" /> : <small>No limit is set</small>}
            </a>
          )}
          <a className="stat" href="#popular">
            <b>{(played / 3600).toFixed(1)} <i>hours</i></b>Played today
            <small>{played >= 60 ? `${[[d.today.watched, 'watched'], [d.today.listened, 'listened'], [d.today.read, 'read']].filter(([s]) => (s as number) >= 60).map(([s, word]) => `${hours(s as number)} ${word}`).join(', ')}, by ${plural(d.today.people, 'person', 'people')}` : 'Nothing finished playing yet today'}</small>
          </a>
          {media && (
            <a className="stat" href="#disks">
              <b>{used(media)} <i>%</i></b>Media disk used
              <progress max={100} value={used(media)} aria-label="Media disk used" />
            </a>
          )}
        </div>

        <div className="dash">
          <div>
            <section id="now" aria-labelledby="now-h">
              <div className="sec-h"><h2 id="now-h">Now {d.sessions.length > 0 && <span className="count">{d.sessions.length}</span>}</h2></div>
              {d.sessions.length ? (
                <div className="playing">
                  {d.sessions.map((s) => (
                    <article key={s.key} className="play">
                      {s.cover ? <img className={s.square ? 'cover' : 'poster'} src={s.cover} alt="" /> : <span className={s.square ? 'cover' : 'poster'} />}
                      <div>
                        <p className="meta"><b>{s.who}</b>{s.where}{s.flags.map((f) => <span key={f.word} className={`flag ${f.marked ? 'stuck' : 'quiet'}`}>{f.word}</span>)}</p>
                        <h3>{s.title}</h3>
                        {s.by && <p>{s.by}</p>}
                        <progress max={s.max} value={Math.min(s.value, s.max)} aria-label={`${s.who}'s place`} />
                        <p className="ends"><span>{s.place}</span><span>{s.more}</span></p>
                      </div>
                    </article>
                  ))}
                </div>
              ) : <p className="muted">Nobody is watching, listening or reading right now.</p>}
              {d.kindle && (
                <>
                  <h3 className="sub kindle-h">Last read on the Kindle</h3>
                  <div className="playing">
                    <article className="play">
                      {d.kindle.cover ? <img className="poster" src={d.kindle.cover} alt="" /> : <span className="poster" />}
                      <div>
                        <p className="meta"><b>Kindle with KOReader</b>{d.kindle.last && <span className="flag quiet">Last read {at(d.kindle.last)}</span>}</p>
                        <h3>{d.kindle.title}</h3>
                        {d.kindle.by && <p>{d.kindle.by}</p>}
                        <progress max={1} value={d.kindle.progress} aria-label="Place in the book" />
                        <p className="ends"><span>{Math.round(d.kindle.progress * 100)}%{d.kindle.today >= 60 ? `, ${clock(d.kindle.today)} read today` : ''}</span><span>A Kindle reports when a book is closed or it sleeps</span></p>
                      </div>
                    </article>
                  </div>
                </>
              )}
            </section>

            <section id="popular" aria-labelledby="popular-h">
              <div className="sec-h">
                <h2 id="popular-h">Most popular</h2>
                <nav className="range" aria-label="Period">
                  {(Object.keys(PERIODS) as Period[]).map((p) => <Link key={p} href={p === '30' ? '/admin/dashboard' : `/admin/dashboard?period=${p}`} aria-current={p === period ? 'true' : undefined} scroll={false}>{PERIODS[p]}</Link>)}
                </nav>
              </div>
              <div className="tops">
                <Ranked name="Films" rows={d.popular.film} unit={(t) => [String(t.plays), t.plays === 1 ? 'play' : 'plays']} />
                <Ranked name="Shows" rows={d.popular.show} unit={(t) => [String(t.plays), t.plays === 1 ? 'episode' : 'episodes']} />
                <Ranked name="Audiobooks" rows={d.popular.audiobook} unit={(t) => [hours(t.seconds), 'listened']} square />
                <Ranked name="Podcasts" rows={d.popular.podcast} unit={(t) => [hours(t.seconds), 'listened']} square />
                <Ranked name="Books on the Kindle" rows={d.popular.book} unit={(t) => [hours(t.seconds), 'read']} />
              </div>
              {!Object.values(d.popular).some((rows) => rows.length) && <p className="muted">Nothing was played in this time.</p>}
              {d.named.authors.length > 0 && (
                <details>
                  <summary>Authors, narrators and genres listened to most</summary>
                  <div className="tops">
                    <Named name="Authors" rows={d.named.authors} />
                    <Named name="Narrators" rows={d.named.narrators} />
                    <Named name="Genres" rows={d.named.genres} />
                  </div>
                </details>
              )}
            </section>

            <section id="people" aria-labelledby="people-h">
              <div className="sec-h"><h2 id="people-h">People: {PERIODS[period].toLowerCase()}</h2></div>
              <div className="scroll" tabIndex={0} role="region" aria-labelledby="people-h">
                <table>
                  <thead><tr><th scope="col">Person</th><th scope="col">Watched</th><th scope="col">Listened</th><th scope="col">Read</th><th scope="col">Requests</th><th scope="col">Last played</th><th scope="col">Mostly on</th></tr></thead>
                  <tbody>
                    {d.people.map((p) => (
                      <tr key={`${p.name} ${p.note}`}>
                        <td><b>{p.name}</b>{p.note && <span className="muted"> in {p.note}</span>}</td>
                        <td>{p.watched >= 60 ? `${hours(p.watched)}, ${plural(p.plays, 'play')}` : 'None'}</td>
                        <td>{hours(p.listened)}</td>
                        <td>{hours(p.read)}</td>
                        <td>{p.requests ? p.requests.toLocaleString('en-GB') : 'None'}</td>
                        <td className="wrap">{p.last ? `${p.lastTitle}, ${at(p.last)}` : ''}</td>
                        <td>{p.devices.join(', ')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="in note">A name "in Plex" or "in Audiobookshelf" is not linked to an account here. Plex names are linked under Accounts on the Admin page.</p>
            </section>

            {anyPlays && (
              <section id="when" aria-labelledby="when-h">
                <div className="sec-h"><h2 id="when-h">When and how</h2></div>
                <div className="charts">
                  <div className="panel">
                    <h2>Hours a day, last 30 days</h2>
                    <div className="bars stack" role="img" aria-label={`Hours played each day for 30 days. The busiest was ${day.format(new Date(`${busiest.day}T12:00:00`))} with ${hours(busiest.watched + busiest.listened + busiest.read)}.`}>
                      {d.charts.days.map((x) => <span key={x.day}><i style={{ height: `${(x.watched / dayMost) * 100}%` }} /><i className="b" style={{ height: `${(x.listened / dayMost) * 100}%` }} /><i className="c" style={{ height: `${(x.read / dayMost) * 100}%` }} /></span>)}
                    </div>
                    <p className="axis"><span>{day.format(new Date(`${d.charts.days[0]!.day}T12:00:00`))}</span><span>{day.format(new Date(`${d.charts.days.at(-1)!.day}T12:00:00`))}</span></p>
                    <p className="key"><span>Watched</span><span className="b">Listened</span><span className="c">Read</span></p>
                  </div>
                  <div className="panel">
                    <h2>Hour of the day</h2>
                    <div className="bars" role="img" aria-label={`Plays by the hour they started. Most start at ${String(d.charts.hours.indexOf(hourMost)).padStart(2, '0')}:00.`}>
                      {d.charts.hours.map((n, hour) => <i key={hour} style={{ height: `${(n / hourMost) * 100}%` }} />)}
                    </div>
                    <p className="axis"><span>00</span><span>06</span><span>12</span><span>18</span><span>23</span></p>
                  </div>
                  <div className="panel">
                    <h2>Day of the week</h2>
                    <ul className="share">{d.charts.weekdays.map((seconds, i) => <li key={WEEKDAYS[i]}>{WEEKDAYS[i]}<progress max={weekMost} value={seconds} aria-label={WEEKDAYS[i]} /><span className="n">{hours(seconds)}</span></li>)}</ul>
                  </div>
                  {d.charts.streams.length + d.charts.devices.length + d.charts.pictures.length > 0 && (
                    <div className="panel">
                      <h2>How Plex played it</h2>
                      <Share name="Stream" rows={d.charts.streams} />
                      <Share name="Device" rows={d.charts.devices} />
                      <Share name="Picture" rows={d.charts.pictures} />
                    </div>
                  )}
                </div>
              </section>
            )}
          </div>

          <div>
            {dl && (
              <section className="panel" id="downloads" aria-labelledby="downloads-h">
                <h2 id="downloads-h">Downloads</h2>
                <div className="speed">
                  <p><b>{speed(dl.down).split(' ')[0]} <i>{speed(dl.down).split(' ')[1]}</i></b><span>Down, {dl.downLimit > 0 ? `limit ${speed(dl.downLimit)}` : 'no limit'}</span></p>
                  <p><b>{speed(dl.up).split(' ')[0]} <i>{speed(dl.up).split(' ')[1]}</i></b><span>Up, {dl.upLimit > 0 ? `limit ${speed(dl.upLimit)}` : 'no limit'}</span></p>
                </div>
                {dl.history && (
                  <>
                    <div className="bars short" role="img" aria-label={`Download speed over the last hour, between ${speed(Math.min(...dl.history))} and ${speed(Math.max(...dl.history))}.`}>
                      {dl.history.map((bytes, i) => <i key={i} style={{ height: `${(bytes / speedMost) * 100}%` }} />)}
                    </div>
                    <p className="axis"><span>1 hour ago</span><span>Down</span><span>Now</span></p>
                  </>
                )}
                {dl.active.length > 0 && (
                  <>
                    <p className="sub">Downloading now</p>
                    <ul className="dl">
                      {dl.active.map((t) => (
                        <li key={t.name}>
                          <b title={t.name}>{t.name}</b>
                          <progress max={100} value={t.percent} aria-label={t.name} />
                          <p className="ends"><span>{t.percent}%, {speed(t.speed)}, {plural(t.seeds, 'seed')}</span><span>{t.left === null ? '' : `${clock(t.left)} left`}</span></p>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                {dl.waiting > 0 && (
                  <details>
                    <summary>{plural(dl.waiting, 'more is', 'more are')} waiting</summary>
                    <ul className="lines">
                      {dl.waitingNames.map((t) => <li key={t.name}><b>{t.name}</b> {t.percent}%, {t.seeds ? plural(t.seeds, 'seed') : 'no seeds'}</li>)}
                      {dl.waiting > dl.waitingNames.length && <li>And {dl.waiting - dl.waitingNames.length} more.</li>}
                    </ul>
                  </details>
                )}
                <p className="sub">Waiting in line</p>
                <dl className="figs">
                  {([['Films', dl.queue.films], ['Episodes', dl.queue.episodes], ['Music', dl.queue.music]] as const).filter(([, n]) => n !== null).map(([name, n]) => <div key={name}><dt>{name}</dt><dd>{n!.toLocaleString('en-GB')}</dd></div>)}
                </dl>
                <p className="sub">Since the start</p>
                <dl className="figs">
                  <div><dt>Downloaded</dt><dd>{size(dl.totals.downloaded)}</dd></div>
                  <div><dt>Uploaded</dt><dd>{size(dl.totals.uploaded)}</dd></div>
                  <div><dt>Ratio</dt><dd>{dl.totals.ratio}</dd></div>
                  <div><dt>Torrents</dt><dd>{dl.totals.torrents.toLocaleString('en-GB')}</dd></div>
                </dl>
                <ul className="dots under">
                  {dl.vpn && <li className={dl.vpn.up ? undefined : 'down'}><b>VPN</b>{dl.vpn.up ? <span className="v">{dl.vpn.port ? `Port ${dl.vpn.port} forwarded` : 'No port forwarded'}</span> : <>Down</>}</li>}
                  <li><b>qBittorrent</b><span className="v">{plural(dl.peers, 'peer')} found</span></li>
                </ul>
              </section>
            )}

            <section className="panel" id="library" aria-labelledby="library-h">
              <h2 id="library-h">Library</h2>
              <dl className="figs">
                {d.library.films !== null && <div><dt>Films</dt><dd>{d.library.films.toLocaleString('en-GB')}{d.library.filmsMissing ? <span className="muted"> ({d.library.filmsMissing.toLocaleString('en-GB')} missing)</span> : null}</dd></div>}
                {d.library.shows !== null && <div><dt>Shows</dt><dd>{d.library.shows.toLocaleString('en-GB')}{d.library.episodesMissing ? <span className="muted"> ({plural(d.library.episodesMissing, 'episode')} missing)</span> : null}</dd></div>}
                {d.library.shelves.map((s) => <div key={s.name}><dt>{s.name} in Audiobookshelf</dt><dd>{s.items.toLocaleString('en-GB')}{!s.podcasts && s.seconds ? `, ${hours(s.seconds)}` : ''}</dd></div>)}
                {d.library.kavita && <div><dt>Ebooks in Kavita</dt><dd>{d.library.kavita.ebooks.toLocaleString('en-GB')}</dd></div>}
                {d.library.kavita && <div><dt>Series in Kavita</dt><dd>{d.library.kavita.series.toLocaleString('en-GB')}, {plural(d.library.kavita.files, 'file')}</dd></div>}
              </dl>
              {d.library.added.length > 0 && (
                <>
                  <p className="sub">Added to Plex lately</p>
                  <div className="added">{d.library.added.map((a) => <img key={a.cover} className="poster" src={a.cover!} alt={`Poster of ${a.title}${a.at ? `, added ${day.format(a.at)}` : ''}`} title={a.title} loading="lazy" />)}</div>
                </>
              )}
              {d.library.largest.length > 0 && (
                <details>
                  <summary>The largest in Audiobookshelf</summary>
                  <ul className="lines">{d.library.largest.map((i) => <li key={i.title}><b>{i.title}</b> {i.kind}, {size(i.size)}</li>)}</ul>
                </details>
              )}
            </section>

            {d.kindleYear && (
              <section className="panel" id="reading" aria-labelledby="reading-h">
                <h2 id="reading-h">The Kindle in {d.kindleYear.year}</h2>
                <dl className="figs">
                  <div><dt>Read</dt><dd>{hours(d.kindleYear.seconds)}</dd></div>
                  <div><dt>Books finished</dt><dd>{d.kindleYear.finished.toLocaleString('en-GB')}</dd></div>
                  <div><dt>Words</dt><dd>{d.kindleYear.words.toLocaleString('en-GB')}</dd></div>
                  <div><dt>Comic and manga pages</dt><dd>{d.kindleYear.pages.toLocaleString('en-GB')}</dd></div>
                  <div><dt>Best streak</dt><dd>{plural(d.kindleYear.streak, 'day')}</dd></div>
                </dl>
                {nook && <p className="in under"><a href={nook}>The Reading Nook</a></p>}
              </section>
            )}

            {d.library.disks.length > 0 && (
              <section className="panel" id="disks" aria-labelledby="disks-h">
                <h2 id="disks-h">Disk space</h2>
                {d.library.disks.map((disk) => (
                  <div key={disk.name} className="disk">
                    <progress max={100} value={used(disk)} aria-label={`${disk.name === 'data' ? 'Media' : 'Settings'} disk used`} />
                    <p>{disk.says}</p>
                  </div>
                ))}
              </section>
            )}
          </div>
        </div>
      </div>
    </main>
  )
}
