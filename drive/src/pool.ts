// Nhớ những đoạn đã gửi lên Telegram mà file của chúng chưa ghi xong vào sổ.
// Đứt mạng hay tắt ổ giữa chừng thì lần sau chỉ gửi phần còn thiếu.
import { readFileSync } from 'node:fs'
import { rename, writeFile } from 'node:fs/promises'

const KEEP = 7 * 24 * 60 * 60 * 1000 // trang web coi đoạn không ai dùng sau 8 ngày là rác

export interface Sent {
  digest: string // SHA-256 của dữ liệu gốc
  size: number
  messageId: number
  hash: string // SHA-256 của bản nằm trên Telegram
  at: number
}

export function openPool(file: string) {
  let list: Sent[] = []
  try {
    list = (JSON.parse(readFileSync(file, 'utf8')) as Sent[]).filter((s) => Date.now() - s.at < KEEP)
  } catch {} // chưa có, hoặc hỏng: chỉ phải gửi lại, không mất gì
  const busy = new Set<number>() // đang thuộc về một file khác, không được dùng chung
  let writing = Promise.resolve()
  const save = () =>
    (writing = writing.then(async () => {
      await writeFile(file + '.new', JSON.stringify(list))
      await rename(file + '.new', file)
    }).catch(() => {}))
  return {
    take(digest: string, size: number): Sent | undefined {
      const found = list.find((s) => s.digest === digest && s.size === size && !busy.has(s.messageId))
      if (found) busy.add(found.messageId)
      return found
    },
    add(sent: Sent): Promise<void> {
      list.push(sent)
      busy.add(sent.messageId)
      return save()
    },
    // Không gửi nữa nhưng còn dùng được cho lần sau.
    release: (ids: number[]) => ids.forEach((id) => busy.delete(id)),
    // Đã ghi vào sổ, hoặc không còn dùng được.
    forget(ids: number[]): Promise<void> {
      const gone = new Set(ids)
      list = list.filter((s) => !gone.has(s.messageId))
      ids.forEach((id) => busy.delete(id))
      return save()
    },
  }
}
