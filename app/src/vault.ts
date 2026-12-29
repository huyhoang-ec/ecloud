// Két giữ chìa chính. Chìa chính là 160 bit ngẫu nhiên, có hai cách lấy lại:
//   - mật khẩu mã hoá: Argon2id biến mật khẩu thành khoá để mở bản chìa chính đã bọc trên Supabase
//   - mã khôi phục: chính là chìa chính viết thành chữ, nên dùng được cả khi mất Supabase
import { argon2idAsync } from '@noble/hashes/argon2.js'

const SECRET = 20
const ARGON = { t: 3, m: 128 * 1024, p: 1 } // 3 vòng, 128 MB bộ nhớ: làm việc dò mật khẩu trở nên rất đắt
const DATABASE = 'edrive-keys'

type Bytes = Uint8Array<ArrayBuffer>

// Phần cất trên Supabase. Không có gì ở đây mở được file nếu thiếu mật khẩu.
export interface Vault {
  version: 1
  kdf: { name: 'argon2id'; t: number; m: number; p: number; salt: string }
  iv: string
  box: string // chìa chính đã bọc
  check: string // để biết mã khôi phục hoặc chìa trên máy có đúng kho này không
}

const encode = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
const decode = (text: string): Bytes => Uint8Array.from(atob(text), (c) => c.charCodeAt(0))
const random = (size: number): Bytes => crypto.getRandomValues(new Uint8Array(size))

export const newSecret = () => random(SECRET)

// --- Mã khôi phục: 32 ký tự, bỏ các chữ dễ nhìn nhầm (I, L, O, U) ---

const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

export function toCode(secret: Uint8Array): string {
  const bits = [...secret].map((b) => b.toString(2).padStart(8, '0')).join('')
  const letters = bits.match(/.{5}/g)!.map((five) => LETTERS[parseInt(five, 2)])
  return letters.join('').match(/.{4}/g)!.join('-')
}

export function readCode(code: string): Bytes | null {
  const letters = [...code.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1')]
  const values = letters.map((letter) => LETTERS.indexOf(letter))
  if (values.length !== (SECRET * 8) / 5 || values.includes(-1)) return null
  const bits = values.map((v) => v.toString(2).padStart(5, '0')).join('')
  return Uint8Array.from(bits.match(/.{8}/g)!, (eight) => parseInt(eight, 2))
}

// --- Bọc và mở chìa chính ---

const importMaster = (secret: Bytes) =>
  crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey', 'deriveBits']) // false: không ai xuất ngược ra được

export async function checkOf(master: CryptoKey): Promise<string> {
  const info = new TextEncoder().encode('edrive check v1')
  const bits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info }, master, 128)
  return encode(new Uint8Array(bits))
}

async function passwordKey(password: string, kdf: Vault['kdf']): Promise<CryptoKey> {
  // NFKC: chữ có dấu gõ bằng bộ gõ nào cũng ra cùng một kết quả.
  const raw = await argon2idAsync(password.normalize('NFKC'), decode(kdf.salt), { t: kdf.t, m: kdf.m, p: kdf.p, dkLen: 32 })
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

export async function lock(secret: Bytes, password: string): Promise<Vault> {
  const kdf = { name: 'argon2id' as const, ...ARGON, salt: encode(random(16)) }
  const iv = random(12)
  const box = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await passwordKey(password, kdf), secret)
  return { version: 1, kdf, iv: encode(iv), box: encode(new Uint8Array(box)), check: await checkOf(await importMaster(secret)) }
}

// null là sai mật khẩu.
export async function unlock(vault: Vault, password: string): Promise<CryptoKey | null> {
  const secret = await unlockSecret(vault, password)
  return secret && importMaster(secret)
}

// Như trên, nhưng đưa ra chính chìa chính. Chỉ ổ đĩa trên máy dùng, để cất chìa bằng khoá của Windows.
export async function unlockSecret(vault: Vault, password: string): Promise<Bytes | null> {
  const key = await passwordKey(password, vault.kdf)
  const secret = await crypto.subtle
    .decrypt({ name: 'AES-GCM', iv: decode(vault.iv) }, key, decode(vault.box))
    .catch(() => null)
  return secret && new Uint8Array(secret)
}

// null là sai mã khôi phục.
export async function recover(vault: Vault, code: string): Promise<Bytes | null> {
  const secret = readCode(code)
  if (!secret) return null
  return (await checkOf(await importMaster(secret))) === vault.check ? secret : null
}

export const open = importMaster

// --- Nhớ chìa trên thiết bị này, để chỉ phải nhập mật khẩu một lần ---

function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1)
    request.onupgradeneeded = () => request.result.createObjectStore('keys')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function store<T>(mode: IDBTransactionMode, job: (keys: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await database()
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction('keys', mode)
      const request = job(transaction.objectStore('keys'))
      transaction.oncomplete = () => resolve(request.result)
      transaction.onabort = () => reject(transaction.error)
    })
  } finally {
    db.close()
  }
}

export const remember = (key: CryptoKey) => store('readwrite', (keys) => keys.put(key, 'master'))
export const forget = () => store('readwrite', (keys) => keys.clear())

export async function remembered(vault: Vault): Promise<CryptoKey | null> {
  const key = (await store('readonly', (keys) => keys.get('master'))) as CryptoKey | undefined
  return key && (await checkOf(key)) === vault.check ? key : null
}
