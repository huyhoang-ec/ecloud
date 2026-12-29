// The master key of the store: 160 random bits. Written out as letters it is the recovery code.
import type { webcrypto } from 'node:crypto'

type CryptoKey = webcrypto.CryptoKey
export type Secret = Uint8Array<ArrayBuffer>

const SIZE = 20
const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ' // without letters that are easily misread: I, L, O, U

export const newSecret = (): Secret => crypto.getRandomValues(new Uint8Array(SIZE))

export function toCode(secret: Uint8Array): string {
  const bits = [...secret].map((b) => b.toString(2).padStart(8, '0')).join('')
  const letters = bits.match(/.{5}/g)!.map((five) => LETTERS[parseInt(five, 2)])
  return letters.join('').match(/.{4}/g)!.join('-')
}

export function readCode(code: string): Secret | null {
  const letters = [...code.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1')]
  const values = letters.map((letter) => LETTERS.indexOf(letter))
  if (values.length !== (SIZE * 8) / 5 || values.includes(-1)) return null
  const bits = values.map((v) => v.toString(2).padStart(5, '0')).join('')
  return Uint8Array.from(bits.match(/.{8}/g)!, (eight) => parseInt(eight, 2))
}

export const open = (secret: Secret): Promise<CryptoKey> =>
  crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey', 'deriveBits'])

// A fingerprint of the key, to tell whether a recovery code fits this store. The key cannot be worked out from it.
export async function checkOf(master: CryptoKey): Promise<string> {
  const info = new TextEncoder().encode('edrive check v1')
  const bits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info }, master, 128)
  return Buffer.from(bits).toString('base64url')
}
