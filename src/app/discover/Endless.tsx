'use client'

import Link from 'next/link'
import { Fragment, type ReactNode, useEffect, useRef, useState } from 'react'
import { moreCards } from './actions.tsx'

/** A grid that gets its next page as its end comes near. The More link stays: it works without scripts and after a page that failed. */
export function Endless({ type, genre, page, more, children }: { type: string; genre: number; page: number; more: boolean; children: ReactNode }) {
  const [got, setGot] = useState<{ pages: ReactNode[]; page: number; more: boolean }>({ pages: [], page, more })
  const end = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (!got.more) return
    // a new observer for each page: it reports at once when the end is still in view
    const seen = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      seen.disconnect()
      moreCards(type, genre, got.page + 1).then((next) => {
        if (next) setGot({ pages: [...got.pages, next.cards], page: got.page + 1, more: next.more })
      }, () => {})
    }, { rootMargin: '800px' })
    seen.observe(end.current!)
    return () => seen.disconnect()
  }, [got])
  return (
    <>
      <ul className="grid">{children}{got.pages.map((cards, i) => <Fragment key={i}>{cards}</Fragment>)}</ul>
      {got.more && <p className="note" ref={end}><Link className="btn" href={`/discover/${type}/${genre}?page=${got.page + 1}`}>More</Link></p>}
    </>
  )
}
