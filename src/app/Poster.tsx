import { shown } from '../lib/img.ts'

/** A cover with what sits on it, or the title on a plain tile when there is no picture. */
export const Poster = ({ src, title, eager, children }: { src: string | null; title: string; eager?: boolean; children?: React.ReactNode }) => (
  <span className="art">
    {src ? <img src={shown(src)!} alt="" loading={eager ? undefined : 'lazy'} decoding="async" /> : <span className="blank" aria-hidden="true">{title}</span>}
    {children}
  </span>
)
