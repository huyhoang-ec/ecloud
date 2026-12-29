// What a Mac does differently. There ecloud only shows the store: files are added and changed on Windows.
import { spawnSync } from 'node:child_process'
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { existsSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Ask } from './ask.ts'
import { t } from './words.ts'

export const isMac = process.platform === 'darwin'
export const MAC_HOME = join(homedir(), 'Library/Application Support/ecloud')
export const PLACE = join(homedir(), 'ecloud-drive') // where the store appears

// --- The saved sign-in is encrypted with a key kept in the Keychain ---
const ENTRY = ['-a', 'ecloud', '-s', 'ecloud']
const NOT_FOUND = 44

function keychainKey(create: boolean): Buffer {
  const read = () => spawnSync('/usr/bin/security', ['find-generic-password', ...ENTRY, '-w'], { encoding: 'utf8' })
  let found = read()
  // Only when there is surely no key yet: replacing one would lock the saved sign-in for good.
  if (create && found.status === NOT_FOUND) {
    // Through stdin, because other programs can see the arguments of a command.
    spawnSync('/usr/bin/security', ['-i'], { input: `add-generic-password ${ENTRY.join(' ')} -w ${randomBytes(32).toString('hex')}\n` })
    found = read()
  }
  const key = Buffer.from((found.stdout ?? '').trim(), 'hex')
  if (found.status !== 0 || key.length !== 32) throw new Error(t.secretsLocked)
  return key
}

export function lock(data: Buffer): Buffer {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', keychainKey(true), iv)
  const body = Buffer.concat([cipher.update(data), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), body])
}

export function unlock(data: Buffer): Buffer {
  const cipher = createDecipheriv('aes-256-gcm', keychainKey(false), data.subarray(0, 12), { authTagLength: 16 })
  cipher.setAuthTag(data.subarray(12, 28))
  try {
    return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()])
  } catch {
    throw new Error(t.secretsLocked)
  }
}

// --- rclone: a fixed version from its own site, checked before use ---
const VERSION = 'v1.76.1'
const BUILDS: Record<string, { name: string; sha256: string }> = {
  arm64: { name: `rclone-${VERSION}-osx-arm64`, sha256: 'f8a11796fca19cf93e8f2ea9975c63ce976b48975af3f3ccf734441479eac292' },
  x64: { name: `rclone-${VERSION}-osx-amd64`, sha256: 'e87e6578a46f1f4fc6c47f06cc998b738c6ef4499ead8409f1a85fef63386213' },
}

// Returns the path to rclone.
export async function prepareMac(ask: Ask, home = MAC_HOME): Promise<string> {
  const { name, sha256 } = BUILDS[process.arch]!
  const rclone = join(home, name, 'rclone')
  if (existsSync(rclone)) return rclone
  if ((await ask(t.rcloneNeeded)).toLowerCase() !== 'y') throw new Error(t.programsRefused)
  const failed = new Error(t.notInstalled('rclone', 'https://rclone.org/downloads'))
  const reply = await fetch(`https://downloads.rclone.org/${VERSION}/${name}.zip`).catch(() => { throw failed })
  const data = Buffer.from(await reply.arrayBuffer())
  if (createHash('sha256').update(data).digest('hex') !== sha256) throw failed
  const zip = join(home, name + '.zip')
  writeFileSync(zip, data)
  const { status } = spawnSync('/usr/bin/unzip', ['-qo', zip, '-d', home])
  rmSync(zip, { force: true })
  if (status !== 0 || !existsSync(rclone)) throw failed
  return rclone
}

// --- The folder where the store appears ---
// Ask for the list of mounts. Looking at the folder itself hangs when the program behind it is gone.
export const isMounted = (place: string): boolean =>
  spawnSync('/sbin/mount', { encoding: 'utf8' }).stdout.includes(` on ${place} (`)

// After a crash the folder may still be mounted with nothing behind it.
export function freePlace(place: string): void {
  if (!isMounted(place)) return
  const others = spawnSync('/usr/bin/pgrep', ['-f', 'src/main.ts'], { encoding: 'utf8' }).stdout.split('\n').filter((id) => id && Number(id) !== process.pid)
  if (others.length > 0) throw new Error(t.alreadyOpen)
  spawnSync('/usr/bin/pkill', ['-f', `rclone nfsmount ecloud: ${place}`])
  spawnSync('/sbin/umount', ['-f', place])
}
