// Chữ cái của ổ. Chọn một lần rồi giữ nguyên, để đường dẫn tới file không bao giờ đổi.
import { spawnSync } from 'node:child_process'
import type { Catalog } from './catalog.ts'

// Hỏi Windows, vì ổ DVD trống hay ổ mạng đang mất kết nối cũng đã giữ một chữ.
function usedLetters(): string {
  const { stdout } = spawnSync('powershell.exe', ['-NoProfile', '-Command', '[Environment]::GetLogicalDrives()'], { encoding: 'utf8', windowsHide: true })
  return (stdout ?? '').toUpperCase()
}

export function letterFor(catalog: Pick<Catalog, 'get' | 'set'>, wanted: string | undefined, used = usedLetters): string {
  const known = wanted ?? catalog.get('letter')
  if (known) return known
  let letter = 'E:' // kho lập từ trước khi có chỗ nhớ này đều dùng E:
  if (catalog.get('channel') === null) {
    const taken = used()
    const free = [...'EFGHIJKLMNOPQRSTUVWXYZ'].find((c) => !taken.includes(c + ':'))
    if (!free) throw new Error('Máy đã dùng hết chữ cái ổ đĩa')
    letter = free + ':'
  }
  catalog.set('letter', letter)
  return letter
}
