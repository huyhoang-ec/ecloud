// WinFsp shows the drive, rclone looks after the cache. When one is missing, ask before installing it.
import { spawnSync } from 'node:child_process'
import { existsSync, globSync } from 'node:fs'
import { join } from 'node:path'
import type { Ask } from './ask.ts'
import { isMac, prepareMac } from './mac.ts'
import { t } from './words.ts'

const { LOCALAPPDATA = '', 'ProgramFiles(x86)': PROGRAMS = 'C:\\Program Files (x86)' } = process.env

function findRclone(): string | null {
  // Right after an install this window does not know the new path yet, so look where winget puts it first.
  const [found] = globSync('Microsoft/WinGet/Packages/Rclone.Rclone_*/rclone-*/rclone.exe', { cwd: LOCALAPPDATA })
  if (found) return join(LOCALAPPDATA, found)
  return spawnSync('where', ['rclone'], { stdio: 'ignore' }).status === 0 ? 'rclone' : null
}

const NEEDED = [
  { id: 'WinFsp.WinFsp', page: 'https://winfsp.dev', here: () => existsSync(join(PROGRAMS, 'WinFsp/bin/winfsp-x64.dll')) },
  { id: 'Rclone.Rclone', page: 'https://rclone.org/downloads', here: () => findRclone() !== null },
]

// Returns the path to rclone.
export async function prepare(ask: Ask): Promise<string> {
  if (isMac) return prepareMac(ask)
  const missing = NEEDED.filter((one) => !one.here())
  if (missing.length > 0) {
    const names = missing.map((one) => one.id).join(', ')
    const answer = await ask(t.programsNeeded(names))
    if (answer.toLowerCase() !== 'y') throw new Error(t.programsRefused)
    for (const { id, page, here } of missing) {
      spawnSync('winget', ['install', '--id', id, '-e', '--source', 'winget'], { stdio: 'inherit' })
      if (!here()) throw new Error(t.notInstalled(id, page))
    }
  }
  return findRclone()!
}
