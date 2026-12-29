// Những thứ cần nhớ để lần sau khỏi đăng nhập lại. Windows khoá file này theo tài khoản đang dùng (DPAPI),
// nên chép sang máy khác hay mở bằng tài khoản Windows khác đều không đọc được.
import { execFile } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export const HOME = join(process.env.LOCALAPPDATA ?? '.', 'ecloud')
mkdirSync(HOME, { recursive: true })

function dpapi(action: 'Protect' | 'Unprotect', data: Buffer): Promise<Buffer> {
  const script =
    'Add-Type -AssemblyName System.Security;' +
    '$data = [Convert]::FromBase64String([Console]::In.ReadToEnd());' +
    `[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${action}($data, $null, 'CurrentUser'))`
  return new Promise((resolve, reject) => {
    const child = execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], (error, out) => {
      // Không đưa error ra ngoài: nó có thể kèm dữ liệu.
      if (error) reject(new Error('Windows không khoá hoặc mở được file ghi nhớ đăng nhập'))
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
