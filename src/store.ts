// Cây thư mục trong bộ nhớ, và cách đọc ghi file: file là nhiều đoạn, mỗi đoạn là một tin nhắn trên Telegram.
import { createHash } from 'node:crypto'
import type { Catalog, Part } from './catalog.ts'
import { unsealAt } from './crypto.ts'
import { clean, keyOf, numbered, type Item } from './item.ts'

const WINDOW = 1024 * 1024 // mỗi lần hỏi Telegram 1 MB
const AHEAD = 3 // lấy trước vài khúc kế tiếp
const KEEP = 16 // số khúc giữ trong bộ nhớ. Ít thôi, vì rclone đã có vùng tạm trên ổ cứng
const HEAD = 4096 // khúc nhỏ nhất Telegram cho lấy, đủ chứa phần đầu của một đoạn
const TRIES = 3
const PATIENCE = 60_000 // một khúc chờ quá lâu thì thử lại
const PART_SIZE = 32 * 1024 * 1024 // đoạn nhỏ thì đứt giữa chừng cũng chỉ phải gửi lại ít

type Bytes = Uint8Array<ArrayBuffer>

export interface Remote {
  range(messageId: number): (offset: number, limit: number) => Promise<Uint8Array>
  send(data: Bytes): Promise<{ messageId: number; hash: string }> // mã hoá rồi gửi một đoạn
  stillThere(messageId: number): Promise<boolean>
}

// Yêu cầu không làm được, kèm mã trả lời cho rclone.
export class Refused extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export interface Entry {
  name: string
  item: Item | null // null là thư mục ngoài cùng
}
const ROOT: Entry = { name: '', item: null }
const isFolder = (entry: Entry) => entry.item?.kind !== 'file'

function timeLimit<T>(job: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Telegram không phản hồi')), PATIENCE)
  })
  return Promise.race([job, late]).finally(() => clearTimeout(timer))
}

export function openStore(catalog: Catalog, remote: Remote, onChange: () => void = () => {}) {
  // --- Cây: mỗi thư mục là một bảng tên. Chỉ sửa đúng chỗ thay đổi, nên kho lớn vẫn nhanh. ---
  const folders = new Map<number, Map<string, Entry>>()
  const inside = (id: number) => {
    let folder = folders.get(id)
    if (!folder) folders.set(id, (folder = new Map()))
    return folder
  }
  const link = (item: Item): Item => {
    const folder = inside(item.parentId)
    let name = item.name
    for (let copy = 1; folder.has(keyOf(name)); copy++) name = numbered(item.name, copy)
    folder.set(keyOf(name), { name, item })
    return item
  }
  const unlink = (entry: Entry | null) => {
    if (entry?.item) inside(entry.item.parentId).delete(keyOf(entry.name))
  }
  for (const item of catalog.items()) if (item.deletedAt === null) link(item)

  const find = (path: string[]): Entry | null => {
    let entry: Entry | undefined = ROOT
    for (const name of path) {
      if (!entry || !isFolder(entry)) return null
      entry = inside(entry.item?.id ?? 0).get(keyOf(name))
    }
    return entry ?? null
  }
  const parentOf = (path: string[]): number => {
    const parent = path.length > 0 ? find(path.slice(0, -1)) : null
    if (!parent || !isFolder(parent)) throw new Refused(409, 'không tìm thấy thư mục chứa')
    return parent.item?.id ?? 0
  }

  // --- Gửi file: nhận tới đâu, đủ một đoạn thì gửi đoạn đó ---
  const busy = new Set<number>() // đoạn đang thuộc về một file khác, không được dùng chung
  const sendPart = async (data: Bytes, no: number, mine: number[]): Promise<Part> => {
    const digest = createHash('sha256').update(data).digest('hex')
    // Lần trước đứt giữa chừng thì đoạn này có thể đã nằm trên Telegram.
    for (const { messageId, hash } of catalog.sent(digest, data.length)) {
      if (busy.has(messageId)) continue
      busy.add(messageId)
      mine.push(messageId)
      if (await remote.stillThere(messageId)) return { no, messageId, size: data.length, hash }
      catalog.forgetSent(messageId)
    }
    const sent = await remote.send(data)
    busy.add(sent.messageId)
    mine.push(sent.messageId)
    catalog.addSent(digest, data.length, sent)
    return { no, ...sent, size: data.length }
  }
  const sendParts = async (body: AsyncIterable<Uint8Array>, size: number, mine: number[]): Promise<Part[]> => {
    const parts: Part[] = []
    let data = new Uint8Array(Math.min(PART_SIZE, size))
    let filled = 0
    let received = 0
    for await (const chunk of body) {
      if (received + chunk.length > size) throw new Refused(400, 'dữ liệu dài hơn dung lượng đã báo')
      for (let at = 0; at < chunk.length; ) {
        const piece = chunk.subarray(at, at + data.length - filled)
        data.set(piece, filled)
        filled += piece.length
        at += piece.length
        received += piece.length
        if (filled < data.length) continue
        parts.push(await sendPart(data, parts.length + 1, mine))
        data = new Uint8Array(Math.min(PART_SIZE, size - received))
        filled = 0
      }
    }
    if (received !== size) throw new Refused(400, 'dữ liệu bị thiếu')
    return parts
  }

  // --- Đọc: các khúc vừa lấy từ Telegram, còn nguyên mã hoá ---
  const windows = new Map<string, Promise<Uint8Array>>()
  const openPart = (part: Part, encrypted: boolean) => {
    const range = remote.range(part.messageId)
    const fetch = async (offset: number, limit: number) => {
      for (let attempt = 1; ; attempt++) {
        try {
          return await timeLimit(range(offset, limit))
        } catch (error) {
          if (attempt === TRIES) throw error
          await new Promise((done) => setTimeout(done, attempt * 1000))
        }
      }
    }
    const window = (index: number): Promise<Uint8Array> => {
      const key = `${part.messageId}/${index}`
      const data = windows.get(key) ?? fetch(index * WINDOW, WINDOW)
      windows.delete(key)
      windows.set(key, data) // đưa xuống cuối: vừa dùng xong
      data.catch(() => {
        if (windows.get(key) === data) windows.delete(key)
      })
      for (const old of windows.keys()) {
        if (windows.size <= KEEP) break
        windows.delete(old)
      }
      return data
    }
    const raw = async (a: number, b: number): Promise<Bytes> => {
      // Đọc giữa file cũng cần vài byte ở đầu đoạn. Khỏi phải kéo cả 1 MB chỉ vì chúng.
      if (b <= HEAD && !windows.has(`${part.messageId}/0`)) return new Uint8Array((await fetch(0, HEAD)).subarray(a, b))
      const first = Math.floor(a / WINDOW)
      const last = Math.floor((b - 1) / WINDOW)
      const out = new Uint8Array(b - a)
      const pieces = await Promise.all(Array.from({ length: last - first + 1 }, (_, i) => window(first + i)))
      for (const [i, piece] of pieces.entries()) {
        const at = (first + i) * WINDOW
        if (at + piece.length < Math.min(b, at + WINDOW)) throw new Error('dữ liệu bị thiếu')
        out.set(piece.subarray(Math.max(0, a - at), Math.max(0, b - at)), Math.max(0, at - a))
      }
      return out
    }
    return { read: encrypted ? unsealAt(raw, part.size) : raw, warm: (index: number) => void window(index).catch(() => {}) }
  }

  const files = new Map<number, ({ from: number; size: number } & ReturnType<typeof openPart>)[]>()
  const openFile = (item: Item) => {
    const known = files.get(item.id)
    if (known) return known
    let end = 0
    const list = catalog.parts(item.id)
      .map((part) => ({ from: (end += part.size) - part.size, size: part.size, ...openPart(part, item.encrypted) }))
    if (end !== item.size) throw new Error('Sổ thiếu thông tin các đoạn của file')
    files.set(item.id, list)
    return list
  }

  const changed = <T,>(result: T): T => {
    onChange()
    return result
  }

  return {
    find,

    // Đúng cả chữ hoa chữ thường. Nếu không, lúc đổi 'a.txt' thành 'A.txt' rclone sẽ tưởng 'A.txt' là file khác và xoá nó.
    exact(path: string[]): Entry | null {
      const entry = find(path)
      return entry && clean(entry.name) === clean(path.at(-1) ?? '') ? entry : null
    },

    list: (entry: Entry): Entry[] => (isFolder(entry) ? [...inside(entry.item?.id ?? 0).values()] : []),

    // Tạo file mới, hoặc thay nội dung file đã có. Chưa gửi đủ thì sổ chưa đổi gì.
    async put(path: string[], size: number, body: AsyncIterable<Uint8Array>): Promise<Item> {
      parentOf(path)
      const mine: number[] = []
      try {
        const parts = await sendParts(body, size, mine)
        const parentId = parentOf(path) // trong lúc gửi, thư mục có thể đã bị chuyển đi
        const old = find(path)
        if (old && isFolder(old)) throw new Refused(405, 'đã có thư mục trùng tên')
        const item = catalog.addFile(parentId, clean(path.at(-1)!), size, parts, old?.item!.id)
        unlink(old)
        return changed(link(item))
      } finally {
        for (const id of mine) busy.delete(id)
      }
    },

    makeFolder(path: string[]): Item {
      const parentId = parentOf(path)
      if (find(path)) throw new Refused(405, 'đã có mục trùng tên')
      return changed(link(catalog.addFolder(parentId, clean(path.at(-1)!))))
    },

    move(from: string[], to: string[], overwrite: boolean): Item {
      const entry = find(from)
      if (!entry?.item) throw new Refused(404, 'không tìm thấy mục cần chuyển')
      const parentId = parentOf(to)
      for (let i = 1; i < to.length; i++) {
        if (find(to.slice(0, i))?.item?.id === entry.item.id) throw new Refused(409, 'không thể chuyển thư mục vào chính nó')
      }
      const there = find(to)
      const old = there?.item?.id === entry.item.id ? null : there // chỉ đổi hoa thường thì không phải ghi đè
      if (old && !overwrite) throw new Refused(412, 'đã có mục trùng tên')
      const item = catalog.place(entry.item.id, parentId, clean(to.at(-1)!), old?.item!.id)
      unlink(old)
      unlink(entry)
      return changed(link(item))
    },

    remove(path: string[]): Item {
      const entry = find(path)
      if (!entry?.item) throw new Refused(404, 'không tìm thấy mục cần xoá')
      const item = catalog.trash(entry.item.id)
      unlink(entry)
      return changed(item)
    },

    // Các byte từ from đến trước to. Chỉ hỏi Telegram những khúc chứa chúng.
    async *read(item: Item, from: number, to: number): AsyncGenerator<Bytes> {
      const parts = openFile(item)
      for (let at = from; at < to; ) {
        const part = parts.findLast((p) => p.from <= at)!
        const a = at - part.from
        const end = Math.min(part.size, to - part.from)
        const index = Math.floor(a / WINDOW)
        const b = Math.min(end, (index + 1) * WINDOW)
        const data = part.read(a, b)
        for (let i = index + 1; i <= index + AHEAD && i * WINDOW < end; i++) part.warm(i)
        yield await data
        at = part.from + b
      }
    },
  }
}

export type Store = ReturnType<typeof openStore>
