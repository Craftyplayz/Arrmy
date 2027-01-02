import { accountOrRefusal } from '../../../lib/auth/session.ts'
import { vouchedFor } from '../../../lib/img.ts'
import { allowed, fullSize, isPicture, MAX_BYTES, pictureStore } from '../../../lib/imgrules.ts'

const refused = (status: number, error: string) => Response.json({ error }, { status })

/** Fetches going on right now. The sign-in page's wall asks for 45 at once; past this, someone is making Arrmy download for them. */
const MOST_AT_ONCE = 60
let going = 0

/** Next would answer HEAD by running GET, downloading the picture for nobody. */
export const HEAD = () => new Response(null, { status: 405, headers: { allow: 'GET' } })

// The same posters are on everyone's home page: 32 MB of the small ones stay in memory, so only the first to ask waits for the art site.
// shortcut: nothing is kept on disk, and a browser keeps its own copy for 30 days; keep files on disk if the art sites get slow or rate-limit.
const store = pictureStore(32 * 1024 * 1024, 300 * 1024)
const sent = (type: string, bytes: Uint8Array) => new Response(bytes as BodyInit, {
  headers: {
    'content-type': type, 'cache-control': 'private, max-age=2592000, immutable',
    'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox",
  },
})

/** A poster, backdrop or photo from one of the known art sites, fetched by Arrmy so the browser never contacts that site. */
export async function GET(request: Request) {
  const query = new URL(request.url).searchParams, asked = query.get('u') ?? ''
  let url = allowed(asked)
  if (!url) return refused(400, 'Not a picture Arrmy fetches')
  if (!vouchedFor(asked, query.get('s'))) {
    const account = await accountOrRefusal(request)
    if (account instanceof Response) return account
  }
  const have = store.get(asked)
  if (have) return sent(have.type, have.bytes)
  if (going >= MOST_AT_ONCE) return refused(503, 'Too many pictures at once')
  going++
  try {
    // one limit for the whole fetch, redirects included, and it stops when the browser goes away
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10_000)])
    let answer: Response | undefined
    // a redirect is followed by hand, and only to a known site
    for (let hop = 0; hop < 4 && url; hop++) {
      const get = () => fetch(url!, { redirect: 'manual', signal, headers: { accept: 'image/avif,image/webp,image/*' } })
      // once more: a connection the art site closed while it sat unused fails the first fetch that takes it
      answer = await get().catch((error) => { if (signal.aborted) throw error; return get() })
      // TheTVDB answers 403 for a file it does not have
      const full = answer.status === 403 || answer.status === 404 ? fullSize(url.href) : null
      if (full) { // a poster it has no small version of
        await answer.body?.cancel()
        url = allowed(full)
        answer = undefined
        continue
      }
      if (answer.status < 300 || answer.status >= 400) break
      await answer.body?.cancel()
      const next = answer.headers.get('location')
      url = next ? allowed(new URL(next, url).href) : null
      answer = undefined
    }
    if (!answer?.ok || !answer.body) {
      console.error(`[img] ${url?.hostname ?? 'a redirect to an unknown site'}: ${answer?.status ?? 'refused'}`)
      return refused(502, 'The picture could not be fetched')
    }
    const type = answer.headers.get('content-type')
    if (!isPicture(type) || Number(answer.headers.get('content-length') ?? 0) > MAX_BYTES) {
      await answer.body.cancel()
      return refused(502, 'Not a picture, or too large')
    }
    const parts: Uint8Array[] = []
    let bytes = 0
    for await (const part of answer.body as unknown as AsyncIterable<Uint8Array>) {
      if ((bytes += part.length) > MAX_BYTES) return refused(502, 'Not a picture, or too large')
      parts.push(part)
    }
    const picture = Buffer.concat(parts)
    store.set(asked, type!, picture)
    return sent(type!, picture)
  } catch (error) {
    console.error(`[img] ${url?.hostname}: ${(error as Error).message} ${((error as Error).cause as NodeJS.ErrnoException | undefined)?.code ?? ''}`)
    return refused(502, 'The picture could not be fetched')
  } finally {
    going--
  }
}
