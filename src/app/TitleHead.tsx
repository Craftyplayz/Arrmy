import type { ReactNode } from 'react'
import { shown } from '../lib/img.ts'
import { smaller } from './Poster.tsx'
import type { SearchResult } from '../lib/requests/index.ts'
import { duration, MEDIA_TYPES } from './requests/view.ts'

type Facts = Pick<SearchResult, 'author' | 'mediaType' | 'title' | 'year' | 'poster' | 'overview' | 'backdrop' | 'rating' | 'runtime' | 'genres' | 'trailer' | 'about'> & { narrator?: string | null }

/** The top of a title's page, the same whether it has been requested or not: backdrop, poster, name, then `children`, facts and overview. */
export function TitleHead({ title: t, children }: { title: Facts; children?: ReactNode }) {
  const facts = [
    t.about, t.rating && `Rated ${t.rating.toFixed(1)} out of 10`, t.runtime && `${duration(t.runtime * 60_000)}${t.mediaType === 'tv' ? ' an episode' : ''}`, t.genres.join(', '),
  ].filter(Boolean)
  return (
    <>
      {t.backdrop && <div className="scene"><img src={shown(t.backdrop, 'backdrop')!} alt="" fetchPriority="high" /></div>}
      <div className="film">
        <div className="head">
          {t.poster
            ? <img className="poster" src={shown(t.poster)!} {...smaller(t.poster, '(min-width: 900px) 260px, 124px')} alt={`Poster of ${t.title}`} fetchPriority="high" />
            : <span className="poster art"><span className="blank" aria-hidden="true">{t.title}</span></span>}
          <div className="names"><h1>{t.title}</h1><p className="kind">{[t.author, t.narrator && `read by ${t.narrator}`, t.year, MEDIA_TYPES[t.mediaType]].filter(Boolean).join(', ')}</p></div>
        </div>
        {children}
        <div className="about">
          {facts.length > 0 && <p className="facts">{facts.join('. ')}</p>}
          {t.overview && <p className="plot">{t.overview}</p>}
          {t.trailer && <div className="links"><a className="btn" href={t.trailer} target="_blank" rel="noopener">Watch the trailer</a></div>}
        </div>
      </div>
    </>
  )
}
