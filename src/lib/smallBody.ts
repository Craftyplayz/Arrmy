/** The body, or null when it is larger than max bytes: it is never all read first. */
export async function smallBody(request: Request, max: number): Promise<Buffer | null> {
  const parts: Uint8Array[] = []
  let size = 0
  for await (const part of request.body ?? []) {
    if ((size += part.length) > max) return null
    parts.push(part)
  }
  return Buffer.concat(parts)
}
