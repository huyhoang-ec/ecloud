// Mã hoá đầu-cuối: khoá và mở dữ liệu ngay trên máy này. Telegram chỉ thấy bản đã mã hoá.
//
// Từ chìa chính, mỗi đoạn có một khoá con riêng: HKDF-SHA-256(chìa chính, salt ngẫu nhiên).
// Đoạn được chia thành khối 256 KB, mỗi khối mã hoá bằng AES-256-GCM và có tem 16 byte chống sửa.
//
//   | phiên bản (1 byte) | salt (32 byte) | khối 1 + tem | khối 2 + tem | ... |
//
// Nonce của mỗi khối là số thứ tự, kèm dấu "khối cuối". Nhờ vậy đảo khối, bớt khối hay cắt đuôi đều bị phát hiện.

import type { webcrypto } from 'node:crypto'

type CryptoKey = webcrypto.CryptoKey
const VERSION = 1
const SALT = 32
const HEADER = 1 + SALT
const TAG = 16
const BLOCK = 256 * 1024

type Bytes = Uint8Array<ArrayBuffer>
export type Source = AsyncIterable<Uint8Array>
export type Purpose = 'part' | 'backup' // mỗi loại dữ liệu có khoá riêng, không tráo cho nhau được

let master: CryptoKey | undefined

// Chìa chính của kho, đặt một lần khi mở kho.
export function useMaster(key: CryptoKey): void {
  master = key
}

function derive(salt: Bytes, purpose: Purpose): Promise<CryptoKey> {
  if (!master) throw new Error('Kho chưa được mở khoá')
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

// Dung lượng sau khi mã hoá.
export const sealedSize = (size: number) => HEADER + size + TAG * countBlocks(size)

// Lấy đúng số byte cần, dù nguồn đưa từng mẩu to nhỏ khác nhau.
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
        if (rest.length === 0 && !(await more())) throw new Error('dữ liệu bị thiếu')
        const piece = rest.subarray(0, size - filled)
        out.set(piece, filled)
        rest = rest.subarray(piece.length)
        filled += piece.length
      }
      return out
    },
    async end(): Promise<void> {
      while (rest.length === 0) if (!(await more())) return
      throw new Error('dữ liệu bị thừa')
    },
    close: () => iterator.return?.(),
  }
}

export async function* seal(source: Source, size: number, purpose: Purpose = 'part'): AsyncGenerator<Bytes> {
  const input = reader(source)
  try {
    const salt = crypto.getRandomValues(new Uint8Array(SALT)) // gửi lại lần nào là salt mới lần đó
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

// Chỉ đưa ra những khối đã kiểm tra tem.
export async function* unseal(source: Source, size: number, purpose: Purpose = 'part'): AsyncGenerator<Bytes> {
  const input = reader(source)
  try {
    const header = await input.take(HEADER)
    if (header[0] !== VERSION) throw new Error('dữ liệu không đúng định dạng mã hoá')
    const key = await derive(header.slice(1), purpose)
    const blocks = countBlocks(size)
    for (let i = 0; i < blocks; i++) {
      const sealed = await input.take(blockSize(size, i) + TAG)
      const plain = await crypto.subtle
        .decrypt({ name: 'AES-GCM', iv: nonce(i, i === blocks - 1) }, key, sealed)
        .catch(() => { throw new Error('dữ liệu đã bị sửa hoặc sai chìa khoá') })
      yield new Uint8Array(plain)
    }
    await input.end()
  } finally {
    await input.close()
  }
}

// Mở riêng khoảng từ a đến trước b, không cần đi từ đầu đoạn. Dùng để đọc một phần file.
// Mỗi khối có tem riêng, nên phần được đưa ra vẫn là phần đã kiểm tra.
export function unsealAt(read: (a: number, b: number) => Promise<Bytes>, size: number) {
  let key: Promise<CryptoKey> | undefined
  const openKey = async () => {
    const header = await read(0, HEADER)
    if (header[0] !== VERSION) throw new Error('dữ liệu không đúng định dạng mã hoá')
    return derive(header.slice(1), 'part')
  }
  const blocks = countBlocks(size)
  return async (a: number, b: number): Promise<Bytes> => {
    key ??= openKey()
    key.catch(() => { key = undefined })
    const opening = key // lấy khoá và lấy dữ liệu cùng lúc, đỡ một lượt chờ mạng
    const first = Math.floor(a / BLOCK)
    const last = Math.floor((b - 1) / BLOCK)
    const out = new Uint8Array(b - a)
    await Promise.all(Array.from({ length: last - first + 1 }, async (_, n) => {
      const i = first + n
      const at = HEADER + i * (BLOCK + TAG)
      const [sealed, opened] = await Promise.all([read(at, at + blockSize(size, i) + TAG), opening])
      const plain = new Uint8Array(await crypto.subtle
        .decrypt({ name: 'AES-GCM', iv: nonce(i, i === blocks - 1) }, opened, sealed)
        .catch(() => { throw new Error('dữ liệu đã bị sửa hoặc sai chìa khoá') }))
      const start = i * BLOCK
      out.set(plain.subarray(Math.max(0, a - start), b - start), Math.max(0, start - a))
    }))
    return out
  }
}

// Mở một dữ liệu nhỏ nằm trọn trong bộ nhớ, như ảnh thu nhỏ hay bản sao lưu.
export async function unsealSmall(sealed: Uint8Array, purpose: Purpose = 'part'): Promise<Blob> {
  const body = sealed.length - HEADER
  const size = body - TAG * Math.ceil(body / (BLOCK + TAG))
  const blocks: Bytes[] = []
  for await (const block of unseal((async function* () { yield sealed })(), size, purpose)) blocks.push(block)
  return new Blob(blocks)
}
