// End-to-end encryption: data is locked and unlocked on this PC. Telegram only ever sees the encrypted form.
//
// Every part gets its own key, derived from the master key: HKDF-SHA-256(master key, random salt).
// A part is split into 256 KB blocks. Each block is encrypted with AES-256-GCM and carries a 16-byte tag against tampering.
//
//   | version (1 byte) | salt (32 bytes) | block 1 + tag | block 2 + tag | ... |
//
// The nonce of a block is its number plus a "last block" mark, so reordered, missing or cut-off blocks are all detected.

import type { webcrypto } from 'node:crypto'

type CryptoKey = webcrypto.CryptoKey
const VERSION = 1
const SALT = 32
const HEADER = 1 + SALT
const TAG = 16
const BLOCK = 256 * 1024

type Bytes = Uint8Array<ArrayBuffer>
export type Source = AsyncIterable<Uint8Array>
export type Purpose = 'part' | 'backup' // each kind of data has its own key, so one cannot be passed off as the other

let master: CryptoKey | undefined

// The master key of the store, set once when the store opens.
export function useMaster(key: CryptoKey): void {
  master = key
}

function derive(salt: Bytes, purpose: Purpose): Promise<CryptoKey> {
  if (!master) throw new Error('The store is still locked')
  const info = new TextEncoder().encode(`edrive ${purpose} v1`)
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info },
    master,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

function nonce(index: number, last: boolean): Bytes {
  const iv = new Uint8Array(12)
  new DataView(iv.buffer).setUint32(7, index)
  iv[11] = last ? 1 : 0
  return iv
}

const countBlocks = (size: number) => Math.ceil(size / BLOCK)
const blockSize = (size: number, index: number) => Math.min(BLOCK, size - index * BLOCK)

// Size after encryption.
export const sealedSize = (size: number) => HEADER + size + TAG * countBlocks(size)

// Take exactly the bytes needed, however the source slices them.
function reader(source: Source) {
  const iterator = source[Symbol.asyncIterator]()
  let rest: Uint8Array = new Uint8Array(0)
  const more = async () => {
    const { done, value } = await iterator.next()
    if (!done) rest = value
    return !done
  }
  return {
    async take(size: number): Promise<Bytes> {
      const out = new Uint8Array(size)
      for (let filled = 0; filled < size; ) {
        if (rest.length === 0 && !(await more())) throw new Error('data is missing')
        const piece = rest.subarray(0, size - filled)
        out.set(piece, filled)
        rest = rest.subarray(piece.length)
        filled += piece.length
      }
      return out
    },
    async end(): Promise<void> {
      while (rest.length === 0) if (!(await more())) return
      throw new Error('unexpected extra data')
    },
    close: () => iterator.return?.(),
  }
}

export async function* seal(source: Source, size: number, purpose: Purpose = 'part'): AsyncGenerator<Bytes> {
  const input = reader(source)
  try {
    const salt = crypto.getRandomValues(new Uint8Array(SALT)) // a new salt every time, even when sending the same data again
    const key = await derive(salt, purpose)
    yield new Uint8Array([VERSION, ...salt])
    const blocks = countBlocks(size)
    for (let i = 0; i < blocks; i++) {
      const plain = await input.take(blockSize(size, i))
      yield new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce(i, i === blocks - 1) }, key, plain))
    }
    await input.end()
  } finally {
    await input.close()
  }
}

// Only blocks whose tag has been checked are handed out.
export async function* unseal(source: Source, size: number, purpose: Purpose = 'part'): AsyncGenerator<Bytes> {
  const input = reader(source)
  try {
    const header = await input.take(HEADER)
    if (header[0] !== VERSION) throw new Error('not in the encrypted format')
    const key = await derive(header.slice(1), purpose)
    const blocks = countBlocks(size)
    for (let i = 0; i < blocks; i++) {
      const sealed = await input.take(blockSize(size, i) + TAG)
      const plain = await crypto.subtle
        .decrypt({ name: 'AES-GCM', iv: nonce(i, i === blocks - 1) }, key, sealed)
        .catch(() => { throw new Error('data was altered, or this is the wrong key') })
      yield new Uint8Array(plain)
    }
    await input.end()
  } finally {
    await input.close()
  }
}

// Open just the range from a up to b without starting at the beginning of the part. Used to read a piece of a file.
// Every block has its own tag, so whatever is handed out has still been checked.
export function unsealAt(read: (a: number, b: number) => Promise<Bytes>, size: number) {
  let key: Promise<CryptoKey> | undefined
  const openKey = async () => {
    const header = await read(0, HEADER)
    if (header[0] !== VERSION) throw new Error('not in the encrypted format')
    return derive(header.slice(1), 'part')
  }
  const blocks = countBlocks(size)
  return async (a: number, b: number): Promise<Bytes> => {
    key ??= openKey()
    key.catch(() => { key = undefined })
    const opening = key // derive the key and fetch the data together, saving one network wait
    const first = Math.floor(a / BLOCK)
    const last = Math.floor((b - 1) / BLOCK)
    const out = new Uint8Array(b - a)
    await Promise.all(Array.from({ length: last - first + 1 }, async (_, n) => {
      const i = first + n
      const at = HEADER + i * (BLOCK + TAG)
      const [sealed, opened] = await Promise.all([read(at, at + blockSize(size, i) + TAG), opening])
      const plain = new Uint8Array(await crypto.subtle
        .decrypt({ name: 'AES-GCM', iv: nonce(i, i === blocks - 1) }, opened, sealed)
        .catch(() => { throw new Error('data was altered, or this is the wrong key') }))
      const start = i * BLOCK
      out.set(plain.subarray(Math.max(0, a - start), b - start), Math.max(0, start - a))
    }))
    return out
  }
}

// Open something small that fits in memory, such as a backup.
export async function unsealSmall(sealed: Uint8Array, purpose: Purpose = 'part'): Promise<Blob> {
  const body = sealed.length - HEADER
  const size = body - TAG * Math.ceil(body / (BLOCK + TAG))
  const blocks: Bytes[] = []
  for await (const block of unseal((async function* () { yield sealed })(), size, purpose)) blocks.push(block)
  return new Blob(blocks)
}
