import { body, http, HttpError } from '../apps/http.ts'
import { publicText } from '../doctarr/rules.ts'
import { env } from '../env.ts'

export const discordReady = () => !!(env.DISCORD_BOT_TOKEN && env.DISCORD_PUBLIC_KEY && env.DISCORD_GUILD_ID && env.DISCORD_ADMIN_ID)

export async function discord<T>(method: string, path: string, data?: unknown): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await body<T>(await http('discord', `${env.DISCORD_API}${path}`, {
        method,
        headers: { Authorization: `Bot ${env.DISCORD_BOT_TOKEN}`, 'Content-Type': 'application/json', 'User-Agent': 'DiscordBot (self-hosted, 1.0)' },
        body: data === undefined ? undefined : JSON.stringify(data),
      }))
    } catch (error) {
      // too fast: Discord's limit for one channel is a few messages in a few seconds
      if (!(error instanceof HttpError) || error.status !== 429 || attempt >= 5) throw error
      await new Promise((ok) => setTimeout(ok, 5000))
    }
  }
}

/** The only way anything is posted: links and addresses checked, and nobody pinged but the Admin. */
export const post = (channel: string, content: string, components?: unknown[]) =>
  discord<{ id: string }>('POST', `/channels/${channel}/messages`, {
    content: publicText(content, env.PUBLIC_DOMAIN), components, allowed_mentions: { parse: [], users: [env.DISCORD_ADMIN_ID] }, flags: 4, // 4: no link previews
  })

const VIEW_CHANNEL = 1024
type Channel = { id: string; name: string; type: number; permission_overwrites?: { id: string; deny?: string }[] }

/** The channel named doctarr, visible to the Admin and the bot only: release names and logs are not for Requesters. */
export async function doctarrChannel(): Promise<string> {
  const guild = env.DISCORD_GUILD_ID!
  const found = (await discord<Channel[]>('GET', `/guilds/${guild}/channels`)).find((c) => c.type === 0 && c.name === 'doctarr')
  // @everyone has the server's own id
  const hidden = found?.permission_overwrites?.some((o) => o.id === guild && BigInt(o.deny ?? 0) & BigInt(VIEW_CHANNEL))
  if (found && hidden) return found.id
  const me = await discord<{ id: string }>('GET', '/users/@me')
  const see = (id: string) => ({ id, type: 1, allow: String(VIEW_CHANNEL) })
  const permission_overwrites = [{ id: guild, type: 0, deny: String(VIEW_CHANNEL) }, see(env.DISCORD_ADMIN_ID!), see(me.id)]
  // when Discord refuses this, nothing is posted at all
  if (found) await discord('PATCH', `/channels/${found.id}`, { permission_overwrites })
  return found?.id ?? (await discord<{ id: string }>('POST', `/guilds/${guild}/channels`, { name: 'doctarr', type: 0, permission_overwrites })).id
}

export const makeThread = async (name: string) =>
  (await discord<{ id: string }>('POST', `/channels/${await doctarrChannel()}/threads`, { name: publicText(name, env.PUBLIC_DOMAIN).slice(0, 100), type: 11, auto_archive_duration: 10080 })).id
