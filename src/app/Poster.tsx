import { shown } from '../lib/img.ts'

// a card is at most this wide (globals.css: .grid and .strip), so a phone or a plain monitor loads the 342 px picture: about half the bytes
const SIZES = '(min-width: 1700px) 14vw, (min-width: 900px) 20vw, (min-width: 640px) 25vw, 33vw'

/** The choice of a 342 px picture, for one that has that size (TMDB's, TheTVDB's); any other keeps its one address. sizes: how wide the page shows it. */
export function smaller(src: string, sizes = SIZES) {
  const small = shown(src, 'card'), full = shown(src)
  return small !== full && small?.startsWith('/api/img?') ? { srcSet: `${small} 342w, ${full} 500w`, sizes } : {}
}

/** A cover with what sits on it, or the title on a plain tile when there is no picture. */
export const Poster = ({ src, title, eager, children }: { src: string | null; title: string; eager?: boolean; children?: React.ReactNode }) => (
  <span className="art">
    {src ? <img src={shown(src)!} {...smaller(src)} alt="" loading={eager ? undefined : 'lazy'} decoding="async" /> : <span className="blank" aria-hidden="true">{title}</span>}
    {children}
  </span>
)
