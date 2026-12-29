// What must be remembered to avoid signing in again. The file is locked to the current user, by Windows (DPAPI) or by the
// Keychain of a Mac, so it cannot be read on another computer or from another account.
import { execFile } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isMac, lock, MAC_HOME, unlock } from './mac.ts'
import { t } from './words.ts'

export const HOME = isMac ? MAC_HOME : join(process.env.LOCALAPPDATA ?? '.', 'ecloud')
mkdirSync(HOME, { recursive: true, mode: 0o700 })

async function dpapi(action: 'Protect' | 'Unprotect', data: Buffer): Promise<Buffer> {
  if (isMac) return action === 'Protect' ? lock(data) : unlock(data)
  const script =
    'Add-Type -AssemblyName System.Security;' +
    '$data = [Convert]::FromBase64String([Console]::In.ReadToEnd());' +
    `[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${action}($data, $null, 'CurrentUser'))`
  return new Promise((resolve, reject) => {
    const child = execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], (error, out) => {
      // Never pass the error on: it may contain the data.
      if (error) reject(new Error(t.secretsLocked))
      else resolve(Buffer.from(out.trim(), 'base64'))
    })
    child.stdin!.end(data.toString('base64'))
  })
}

export function openSecrets(file = join(HOME, 'secrets.bin')) {
  let values: Promise<Record<string, string>> | undefined
  let writing: Promise<void> = Promise.resolve()
  const load = () =>
    (values ??= readFile(file).then(
      async (data) => JSON.parse((await dpapi('Unprotect', data)).toString()),
      (error) => {
        if (error.code === 'ENOENT') return {}
        throw error
      },
    ))
  const save = () =>
    (writing = writing.catch(() => {}).then(async () => {
      await writeFile(file + '.new', await dpapi('Protect', Buffer.from(JSON.stringify(await load()))))
      await rename(file + '.new', file)
    }))
  return {
    getItem: async (key: string): Promise<string | null> => (await load())[key] ?? null,
    async setItem(key: string, value: string): Promise<void> {
      ;(await load())[key] = value
      await save()
    },
    async removeItem(key: string): Promise<void> {
      delete (await load())[key]
      await save()
    },
  }
}

export const secrets = openSecrets()
