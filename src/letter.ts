// The drive letter. Chosen once and then kept, so file paths never change.
import { spawnSync } from 'node:child_process'
import type { Catalog } from './catalog.ts'
import { t } from './words.ts'

// Ask Windows, because an empty DVD drive or a disconnected network drive also holds a letter.
function usedLetters(): string {
  const { stdout } = spawnSync('powershell.exe', ['-NoProfile', '-Command', '[Environment]::GetLogicalDrives()'], { encoding: 'utf8', windowsHide: true })
  return (stdout ?? '').toUpperCase()
}

export function letterFor(catalog: Pick<Catalog, 'get' | 'set'>, wanted: string | undefined, used = usedLetters): string {
  const known = wanted ?? catalog.get('letter')
  if (known) return known
  let letter = 'E:' // stores created before the letter was remembered all use E:
  if (catalog.get('channel') === null) {
    const taken = used()
    const free = [...'EFGHIJKLMNOPQRSTUVWXYZ'].find((c) => !taken.includes(c + ':'))
    if (!free) throw new Error(t.noLetter)
    letter = free + ':'
  }
  catalog.set('letter', letter)
  return letter
}
