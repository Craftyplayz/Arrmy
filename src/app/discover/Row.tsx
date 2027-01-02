'use client'

import { type ReactNode, useEffect, useRef, useState } from 'react'

/** A named row that scrolls sideways. On laptops two arrows by the name move it a screenful; a phone swipes. */
export function Row({ name, list = 'strip', more, children }: { name: string; list?: string; more?: ReactNode; children: ReactNode }) {
  const strip = useRef<HTMLUListElement>(null)
  const [can, setCan] = useState({ back: false, on: false })
  const read = () => {
    const el = strip.current!
    const back = el.scrollLeft > 1, on = el.scrollLeft + el.clientWidth < el.scrollWidth - 1
    // the same object when nothing changed, or the row would render again for every frame of a swipe
    setCan((can) => (can.back === back && can.on === on ? can : { back, on }))
  }
  useEffect(() => {
    read()
    addEventListener('resize', read)
    return () => removeEventListener('resize', read)
  }, [])
  const go = (way: 1 | -1) => strip.current!.scrollBy({ left: way * strip.current!.clientWidth * 0.9 })
  return (
    <section className="shelf">
      <div className="shelf-h">
        <h2>{name}</h2>
        {more}
        {(can.back || can.on) && (
          <span className="arrows">
            <button type="button" aria-label={`Scroll ${name} back`} disabled={!can.back} onClick={() => go(-1)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7" /></svg></button>
            <button type="button" aria-label={`Scroll ${name} on`} disabled={!can.on} onClick={() => go(1)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7" /></svg></button>
          </span>
        )}
      </div>
      <ul className={list} ref={strip} onScroll={read}>{children}</ul>
    </section>
  )
}
