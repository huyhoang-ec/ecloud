// WinFsp hiện ổ đĩa, rclone lo vùng tạm. Thiếu thì hỏi rồi mới cài.
import { spawnSync } from 'node:child_process'
import { existsSync, globSync } from 'node:fs'
import { join } from 'node:path'
import type { Ask } from './ask.ts'

const { LOCALAPPDATA = '', 'ProgramFiles(x86)': PROGRAMS = 'C:\\Program Files (x86)' } = process.env

function findRclone(): string | null {
  // Vừa cài xong thì cửa sổ cũ chưa biết đường dẫn, nên tìm thẳng trong chỗ winget cài trước.
  const [found] = globSync('Microsoft/WinGet/Packages/Rclone.Rclone_*/rclone-*/rclone.exe', { cwd: LOCALAPPDATA })
  if (found) return join(LOCALAPPDATA, found)
  return spawnSync('where', ['rclone'], { stdio: 'ignore' }).status === 0 ? 'rclone' : null
}

const NEEDED = [
  { id: 'WinFsp.WinFsp', page: 'https://winfsp.dev', here: () => existsSync(join(PROGRAMS, 'WinFsp/bin/winfsp-x64.dll')) },
  { id: 'Rclone.Rclone', page: 'https://rclone.org/downloads', here: () => findRclone() !== null },
]

// Trả về đường dẫn tới rclone.
export async function prepare(ask: Ask): Promise<string> {
  const missing = NEEDED.filter((one) => !one.here())
  if (missing.length > 0) {
    const names = missing.map((one) => one.id).join(', ')
    const answer = await ask(`Cần cài thêm phần mềm miễn phí: ${names}. Cài bằng winget? Windows có thể hỏi quyền, hãy bấm Yes. (y/n)`)
    if (answer.toLowerCase() !== 'y') throw new Error('Chưa cài nên chưa chạy được ổ đĩa')
    for (const { id, page, here } of missing) {
      spawnSync('winget', ['install', '--id', id, '-e', '--source', 'winget'], { stdio: 'inherit' })
      if (!here()) throw new Error(`Không cài được ${id}. Hãy cài từ ${page} rồi mở lại ecloud.`)
    }
  }
  return findRclone()!
}
