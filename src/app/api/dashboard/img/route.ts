import { absCover } from '../../../../lib/apps/audiobookshelf.ts'
import { http } from '../../../../lib/apps/http.ts'
import { kavitaStats } from '../../../../lib/apps/kavita.ts'
import { nookCover } from '../../../../lib/apps/nook.ts'
import { accountOrRefusal } from '../../../../lib/auth/session.ts'
import { pictureAsked } from '../../../../lib/dashboard/rules.ts'
import { env } from '../../../../lib/env.ts'
import { isPicture, MAX_BYTES } from '../../../../lib/imgrules.ts'

const refused = (status: number, error: string) => Response.json({ error }, { status })

export const HEAD = () => new Response(null, { status: 405, headers: { allow: 'GET' } })

/** A poster or cover that only Plex, Audiobookshelf, Kavita or the Reading Nook holds, for the Admin's Dashboard. The keys stay here. */
export async function GET(request: Request) {
  const account = await accountOrRefusal(request, 'admin')
  if (account instanceof Response) return account
  const query = new URL(request.url).searchParams
  const asked = pictureAsked(query.get('from'), query.get('id'))
  if (!asked) return refused(400, 'Not a picture the Dashboard shows')
  try {
    const answer = asked.from === 'plex'
      // Plex makes it small: the stored poster can be several megabytes
      ? await http('plex', `${env.PLEX_URL}/photo/:/transcode?${new URLSearchParams({ width: '240', height: '360', minSize: '1', url: asked.id })}`, { headers: { 'X-Plex-Token': env.PLEX_TOKEN ?? '' } }, 10_000)
      : asked.from === 'abs' ? await absCover(asked.id)
        : asked.from === 'kavita' ? await kavitaStats.cover(Number(asked.id))
          : env.READING_NOOK_URL ? await nookCover(asked.id) : null
    const type = answer?.headers.get('content-type') ?? null
    if (!answer?.body || !isPicture(type)) {
      await answer?.body?.cancel()
      return refused(502, 'Not a picture')
    }
    const bytes = Buffer.from(await answer.arrayBuffer())
    if (bytes.length > MAX_BYTES) return refused(502, 'Too large')
    // after a day the browser shows the cover it has and asks for it again in the background
    return new Response(bytes, {
      headers: { 'content-type': type!, 'cache-control': 'private, max-age=86400, stale-while-revalidate=604800', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" },
    })
  } catch (error) {
    console.error(`[dashboard] picture from ${asked.from}: ${(error as Error).message}`)
    return refused(502, 'The picture could not be fetched')
  }
}
