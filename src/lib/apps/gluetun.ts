import { env } from '../env.ts'
import { body, http } from './http.ts'

/** "running" when the VPN is up. It can say so while qBittorrent is cut off: ask qBittorrent for that. */
export async function vpnStatus(timeout?: number): Promise<string> {
  const response = await http('gluetun', `${env.GLUETUN_URL}/v1/vpn/status`, { headers: { 'X-API-Key': env.GLUETUN_API_KEY ?? '' } }, timeout)
  return (await body<{ status: string }>(response)).status
}

/** The port the VPN forwards to qBittorrent; 0 when there is none. */
export async function vpnPort(timeout?: number): Promise<number> {
  const response = await http('gluetun', `${env.GLUETUN_URL}/v1/openvpn/portforwarded`, { headers: { 'X-API-Key': env.GLUETUN_API_KEY ?? '' } }, timeout)
  return Number((await body<{ port?: number }>(response)).port) || 0
}
