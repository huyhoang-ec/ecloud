// Cây thư mục, cách đọc từng khúc của một file, và các việc tạo, sửa, xoá.
// Không việc nào ở đây xoá hẳn dữ liệu: xoá và ghi đè đều đưa bản cũ vào thùng rác.
import { createHash } from 'node:crypto'
import type { Part } from '../../app/src/catalog'
import { unsealAt } from '../../app/src/crypto'
import { numbered, type Item } from '../../app/src/item'
import { openPool } from './pool'

const WINDOW = 1024 * 1024 // mỗi lần hỏi Telegram 1 MB
const AHEAD = 3 // lấy trước vài khúc kế tiếp
const KEEP = 64 // số khúc giữ trong bộ nhớ, dùng chung cho mọi file
const TRIES = 3
const PATIENCE = 60_000 // một khúc chờ quá lâu thì thử lại
const PART_SIZE = 32 * 1024 * 1024 // như trang web

type Bytes = Uint8Array<ArrayBuffer>

export interface Backend {
  items(): Promise<Item[]>
  parts(item: Item): Promise<Part[]>
  range(messageId: number): (offset: number, limit: number) => Promise<Uint8Array>

  send(data: Bytes): Promise<{ messageId: number; hash: string }> // mã hoá rồi gửi một đoạn
  usable(messageId: number): Promise<boolean> // đoạn còn trên Telegram và chưa thuộc về file nào
  findByMessage(messageId: number): Promise<Item | null>
  addFile(parentId: number, name: string, size: number, thumb: number | null, parts: Part[]): Promise<Item>
  addEmptyFile(parentId: number, name: string): Promise<Item>
  createFolder(parentId: number, name: string): Promise<Item>
  moveItem(id: number, parentId: number, name: string): Promise<Item>
  trashItem(id: number): Promise<Item>
  restoreItem(id: number): Promise<Item>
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
  children: Map<string, Entry> | null // null là file
}

// Sổ bỏ khoảng trắng hai đầu tên, còn Windows không phân biệt hoa thường.
const clean = (name: string) => name.trim().normalize('NFC')
const keyOf = (name: string) => clean(name).toLowerCase()

export function buildTree(items: Item[]): Entry {
  const inside = Map.groupBy(items.filter((i) => i.deletedAt === null), (i) => i.parentId)
  const fill = (id: number) => {
    const children = new Map<string, Entry>()
    for (const item of inside.get(id) ?? []) {
      let name = item.name
      for (let copy = 1; children.has(keyOf(name)); copy++) name = numbered(item.name, copy)
      children.set(keyOf(name), { name, item, children: item.kind === 'folder' ? fill(item.id) : null })
    }
    return children
  }
  return { name: '', item: null, children: fill(0) }
}

function timeLimit<T>(job: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Telegram không phản hồi')), PATIENCE)
  })
  return Promise.race([job, late]).finally(() => clearTimeout(timer))
}

export function openStore(backend: Backend, poolFile: string, { maxAge = 30_000, onChange = () => {} } = {}) {
  // --- Sổ: hỏi lại khi đã cũ. Mất mạng thì tạm dùng bản đang có. ---
  const items = new Map<number, Item>()
  let tree: Entry | undefined
  let changes = 0
  let loadedAt = 0
  let loading: Promise<Entry> | undefined
  const root = async (): Promise<Entry> => {
    if (tree && Date.now() - loadedAt < maxAge) return tree
    const before = changes
    loading ??= backend.items()
      .then((list) => {
        // Vừa có thay đổi trong lúc hỏi thì danh sách này có thể đã cũ, bản đang có mới đúng.
        if (tree && before !== changes) return tree
        items.clear()
        for (const item of list) items.set(item.id, item)
        return (tree = buildTree(list))
      })
      .catch((error) => {
        if (!tree) throw error
        return tree
      })
      .finally(() => {
        loadedAt = Date.now()
        loading = undefined
      })
    return loading
  }
  const find = async (path: string[]): Promise<Entry | null> => {
    let entry: Entry | undefined = await root()
    for (const name of path) entry = entry?.children?.get(keyOf(name))
    return entry ?? null
  }

  // --- Sửa sổ: từng việc một, và cây được cập nhật ngay ---
  let queue: Promise<unknown> = Promise.resolve()
  const change = <T,>(job: () => Promise<T>): Promise<T> => {
    const result = queue.then(job)
    queue = result.catch(() => {})
    return result
  }
  const apply = (item: Item): Item => {
    items.set(item.id, item)
    changes++
    tree = buildTree([...items.values()])
    onChange()
    return item
  }
  const parentOf = async (path: string[]): Promise<number> => {
    const parent = path.length > 0 ? await find(path.slice(0, -1)) : null
    if (!parent?.children) throw new Refused(409, 'không tìm thấy thư mục chứa')
    return parent.item?.id ?? 0
  }
  // Bản cũ nhường chỗ cho bản mới. Không đặt được bản mới thì trả bản cũ về chỗ cũ.
  const replacing = async (old: Item | null | undefined, job: () => Promise<Item>): Promise<Item> => {
    if (old) apply(await backend.trashItem(old.id))
    try {
      return apply(await job())
    } catch (error) {
      if (old) await backend.restoreItem(old.id).then(apply, () => { loadedAt = 0 })
      throw error
    }
  }

  // --- Gửi file: nhận tới đâu, đủ một đoạn thì gửi đoạn đó ---
  const pool = openPool(poolFile)
  const sendPart = async (data: Bytes, no: number, mine: number[]): Promise<Part> => {
    const digest = createHash('sha256').update(data).digest('hex')
    for (;;) {
      const known = pool.take(digest, data.length)
      if (!known) break
      const { messageId, hash } = known
      mine.push(messageId)
      if (await backend.usable(messageId)) return { no, messageId, size: data.length, hash }
      mine.pop()
      await pool.forget([messageId])
    }
    const sent = await backend.send(data)
    mine.push(sent.messageId)
    await pool.add({ digest, size: data.length, ...sent, at: Date.now() })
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

  // --- Các khúc đã lấy từ Telegram, còn nguyên mã hoá ---
  const windows = new Map<string, Promise<Uint8Array>>()
  const openPart = (part: Part, encrypted: boolean) => {
    const range = backend.range(part.messageId)
    const window = (index: number): Promise<Uint8Array> => {
      const fetch = async () => {
        for (let attempt = 1; ; attempt++) {
          try {
            return await timeLimit(range(index * WINDOW, WINDOW))
          } catch (error) {
            if (attempt === TRIES) throw error
            await new Promise((done) => setTimeout(done, attempt * 1000))
          }
        }
      }
      const key = `${part.messageId}/${index}`
      const data = windows.get(key) ?? fetch()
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

  const files = new Map<number, Promise<({ from: number; size: number } & ReturnType<typeof openPart>)[]>>()
  const openFile = (item: Item) => {
    const known = files.get(item.id)
    if (known) return known
    const opened = backend.parts(item).then((parts) => {
      let end = 0
      const list = parts.map((part) => ({ from: (end += part.size) - part.size, size: part.size, ...openPart(part, item.encrypted) }))
      if (end !== item.size) throw new Error('Sổ thiếu thông tin các đoạn của file')
      return list
    })
    files.set(item.id, opened)
    opened.catch(() => files.delete(item.id))
    return opened
  }

  return {
    find,

    // Đúng cả chữ hoa chữ thường. Nếu không, lúc đổi 'a.txt' thành 'A.txt' rclone sẽ tưởng 'A.txt' là file khác và xoá nó.
    async exact(path: string[]): Promise<Entry | null> {
      const entry = await find(path)
      return entry && clean(entry.name) === clean(path.at(-1) ?? '') ? entry : null
    },

    // Tạo file mới, hoặc thay nội dung file đã có. Chưa gửi đủ thì sổ chưa đổi gì.
    async put(path: string[], size: number, body: AsyncIterable<Uint8Array>): Promise<Item> {
      await parentOf(path)
      const mine: number[] = []
      try {
        const parts = await sendParts(body, size, mine)
        const item = await change(async () => {
          const parentId = await parentOf(path)
          const old = await find(path)
          if (old?.children) throw new Refused(405, 'đã có thư mục trùng tên')
          const name = path.at(-1)!
          return replacing(old?.item, async () => {
            if (size === 0) return backend.addEmptyFile(parentId, name)
            try {
              return await backend.addFile(parentId, name, size, null, parts)
            } catch (error) {
              // Mạng chập chờn: sổ có thể đã ghi xong dù báo lỗi.
              const saved = await backend.findByMessage(parts[0]!.messageId).catch(() => null)
              if (saved) return saved
              throw error
            }
          })
        })
        await pool.forget(mine)
        return item
      } catch (error) {
        pool.release(mine)
        throw error
      }
    },

    makeFolder: (path: string[]): Promise<Item> => change(async () => {
      const parentId = await parentOf(path)
      if (await find(path)) throw new Refused(405, 'đã có mục trùng tên')
      return apply(await backend.createFolder(parentId, path.at(-1)!))
    }),

    move: (from: string[], to: string[], overwrite: boolean): Promise<Item> => change(async () => {
      const item = (await find(from))?.item
      if (!item) throw new Refused(404, 'không tìm thấy mục cần chuyển')
      const parentId = await parentOf(to)
      const there = (await find(to))?.item
      const old = there?.id === item.id ? null : there // chỉ đổi hoa thường thì không phải ghi đè
      if (old && !overwrite) throw new Refused(412, 'đã có mục trùng tên')
      return replacing(old, () => backend.moveItem(item.id, parentId, to.at(-1)!))
    }),

    remove: (path: string[]): Promise<Item> => change(async () => {
      const item = (await find(path))?.item
      if (!item) throw new Refused(404, 'không tìm thấy mục cần xoá')
      return apply(await backend.trashItem(item.id))
    }),

    // Các byte từ from đến trước to. Chỉ hỏi Telegram những khúc chứa chúng.
    async *read(item: Item, from: number, to: number): AsyncGenerator<Bytes> {
      const parts = await openFile(item)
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
