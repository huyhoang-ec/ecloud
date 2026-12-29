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

// Trả về đường dẫn tới rclone.
export async function prepare(ask: Ask): Promise<string> {
  const missing = [
    ...(existsSync(join(PROGRAMS, 'WinFsp/bin/winfsp-x64.dll')) ? [] : ['WinFsp.WinFsp']),
    ...(findRclone() ? [] : ['Rclone.Rclone']),
  ]
  if (missing.length > 0) {
    const answer = await ask(`Cần cài thêm phần mềm miễn phí: ${missing.join(', ')}. Cài bằng winget? (y/n)`)
    if (answer.toLowerCase() !== 'y') throw new Error('Chưa cài nên chưa chạy được ổ đĩa')
    for (const id of missing) {
      if (spawnSync('winget', ['install', '--id', id, '-e', '--source', 'winget'], { stdio: 'inherit' }).status !== 0) throw new Error('Không cài được ' + id)
    }
  }
  return findRclone() ?? 'rclone'
}
