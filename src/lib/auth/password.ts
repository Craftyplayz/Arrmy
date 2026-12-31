import { argon2, randomBytes, timingSafeEqual } from 'node:crypto'

// argon2id at RFC 9106's 64 MB setting; Node's 4 worker threads use at most 256 MB together.
// Raising these is safe: each hash carries the parameters it was made with.
const MEMORY = 65536, PASSES = 3, PARALLELISM = 4

const derive = (password: string, nonce: Buffer, memory: number, passes: number, parallelism: number) =>
  new Promise<Buffer>((resolve, reject) =>
    // normalize: phones and PCs can send different bytes for the same accented letter
    argon2('argon2id', { message: password.normalize('NFC'), nonce, memory, passes, parallelism, tagLength: 32 },
      (error, key) => (error ? reject(error) : resolve(key))))

const encode = (salt: Buffer, key: Buffer) =>
  ['argon2id', MEMORY, PASSES, PARALLELISM, salt.toString('base64'), key.toString('base64')].join('$')

// Checked when there is no real hash, so an unknown username takes as long as a wrong password.
const DUMMY = encode(randomBytes(16), randomBytes(32))

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  return encode(salt, await derive(password, salt, MEMORY, PASSES, PARALLELISM))
}

/** No hash (unknown username, switched-off Admin) is always false, after the same work. */
export async function verifyPassword(password: string, hash: string | undefined): Promise<boolean> {
  const [, memory, passes, parallelism, salt, key] = (hash || DUMMY).split('$')
  const derived = await derive(password, Buffer.from(salt, 'base64'), +memory, +passes, +parallelism)
  return timingSafeEqual(derived, Buffer.from(key, 'base64')) && !!hash
}
