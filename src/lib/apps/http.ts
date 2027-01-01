// The one fetch wrapper the app clients share: a timeout, and errors that say what the app said.
export class HttpError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

/** For anything an app said that is stored or shown: it can quote a URL with a key in it. */
export const redact = (text: string) => text.replace(/((?:token|api_?key)=)[^&\s"']+/gi, '$1***')

function said(body: string): string {
  try {
    const json = JSON.parse(body)
    // Radarr, Sonarr and Prowlarr list validation failures; only the message, not the value that was tried
    if (Array.isArray(json)) return json.map((f) => f.errorMessage ?? f.message).filter(Boolean).join('; ')
    return json.message ?? json.error ?? body
  } catch {
    return body
  }
}

export async function http(app: string, url: string, init: RequestInit = {}, timeout = 30_000): Promise<Response> {
  const what = () => `${app} ${init.method ?? 'GET'} ${redact(new URL(url).pathname)}`
  let response: Response
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeout) })
  } catch (error) {
    const cause = (error as { cause?: { code?: string } }).cause?.code
    throw new Error(`${what()}: ${cause ?? (error as Error).message}`)
  }
  if (response.ok) return response
  const body = await response.text().catch(() => '')
  throw new HttpError(redact(`${what()}: ${response.status} ${said(body)}`).slice(0, 500), response.status)
}

/** The body as JSON, as text if it isn't JSON, or undefined if empty. */
export async function body<T>(response: Response): Promise<T> {
  const text = await response.text()
  if (!text) return undefined as T
  try {
    return JSON.parse(text) as T
  } catch {
    return text as T
  }
}
