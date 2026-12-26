// Gom nhiều file và thư mục thành một file .zip trong lúc tải, không cần giữ cả gói trong bộ nhớ.
// Chỉ đóng gói chứ không nén: ảnh và video đã nén sẵn, nén nữa không nhỏ hơn.
import { loadParts, type Part } from './catalog'
import { download, type Cursor, type Sink } from './files'
import { numbered, type Item } from './item'

export interface Entry {
  path: string // đường dẫn trong gói, thư mục thì có dấu / ở cuối
  item: Item
}

// Mọi thứ sẽ nằm trong gói, thư mục đứng trước những gì bên trong nó.
export function listEntries(picked: Item[], all: Item[]): Entry[] {
  const children = Map.groupBy(all.filter((i) => i.deletedAt === null), (i) => i.parentId)
  const parents = new Map(all.map((i) => [i.id, i.parentId]))
  const chosen = new Set(picked.map((i) => i.id))
  // Kết quả tìm kiếm có thể chọn cả thư mục lẫn file bên trong nó, khi đó chỉ lấy một lần.
  const inside = (item: Item) => {
    for (let id = item.parentId; id; id = parents.get(id) ?? 0) if (chosen.has(id)) return true
    return false
  }

  const entries: Entry[] = []
  function add(items: Item[], folder: string): void {
    const used = new Set<string>()
    for (const item of items) {
      // Windows coi 'Anh.jpg' và 'anh.jpg' là một, nên phải thêm (1) kẻo file này đè file kia.
      let copy = 0
      while (used.has(numbered(item.name, copy).toLowerCase())) copy++
      const name = numbered(item.name, copy)
      used.add(name.toLowerCase())
      if (item.kind === 'file') {
        entries.push({ path: folder + name, item })
      } else {
        entries.push({ path: `${folder}${name}/`, item })
        add(children.get(item.id) ?? [], `${folder}${name}/`)
      }
    }
  }
  add(picked.filter((i) => !inside(i)), '')
  return entries
}

// --- CRC-32: mã kiểm tra mà định dạng zip bắt buộc phải có ---

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1
  return n
})
function crc32(data: Uint8Array, crc: number): number {
  crc = ~crc
  for (let i = 0; i < data.length; i++) crc = (crc >>> 8) ^ TABLE[(crc ^ data[i]!) & 255]!
  return ~crc >>> 0
}

// --- Định dạng zip. Số quá lớn cho 4 byte thì ghi theo kiểu ZIP64 ---

const MAX32 = 0xffffffff
const MAX16 = 0xffff
type Field = [bytes: 2 | 4 | 8, value: number]

function pack(...fields: Field[]): Uint8Array {
  const bytes = new Uint8Array(fields.reduce((sum, [size]) => sum + size, 0))
  const view = new DataView(bytes.buffer)
  let at = 0
  for (const [size, value] of fields) {
    if (size === 2) view.setUint16(at, value, true)
    else if (size === 4) view.setUint32(at, value, true)
    else view.setBigUint64(at, BigInt(value), true)
    at += size
  }
  return bytes
}

function join(...pieces: Uint8Array[]): Uint8Array {
  const all = new Uint8Array(pieces.reduce((sum, p) => sum + p.length, 0))
  let at = 0
  for (const piece of pieces) {
    all.set(piece, at)
    at += piece.length
  }
  return all
}

function dosTime(time: number): number {
  const d = new Date(time)
  const day = ((Math.max(d.getFullYear(), 1980) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()
  return ((day << 16) | (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) >>> 0
}

const isHuge = (entry: Entry) => entry.item.size >= MAX32
// Tên là UTF-8. Với file thì mã CRC nằm sau dữ liệu, vì tải xong mới tính được.
const flags = (entry: Entry) => (entry.item.kind === 'file' ? 0x0808 : 0x0800)

function fileHeader(entry: Entry): Uint8Array {
  const name = new TextEncoder().encode(entry.path)
  const huge = isHuge(entry)
  const size = huge ? MAX32 : 0
  const extra = huge ? pack([2, 1], [2, 16], [8, 0], [8, 0]) : new Uint8Array()
  return join(
    pack([4, 0x04034b50], [2, huge ? 45 : 20], [2, flags(entry)], [2, 0], [4, dosTime(entry.item.createdAt)],
      [4, 0], [4, size], [4, size], [2, name.length], [2, extra.length]),
    name, extra,
  )
}

function fileFooter(entry: Entry, crc: number): Uint8Array {
  if (entry.item.kind === 'folder') return new Uint8Array()
  const bytes = isHuge(entry) ? 8 : 4
  return pack([4, 0x08074b50], [4, crc], [bytes, entry.item.size], [bytes, entry.item.size])
}

// Một dòng trong mục lục ở cuối gói.
function indexLine(entry: Entry, crc: number, at: number): Uint8Array {
  const name = new TextEncoder().encode(entry.path)
  const big: Field[] = []
  if (isHuge(entry)) big.push([8, entry.item.size], [8, entry.item.size])
  if (at >= MAX32) big.push([8, at])
  const extra = big.length > 0 ? pack([2, 1], [2, big.length * 8], ...big) : new Uint8Array()
  const version = big.length > 0 ? 45 : 20
  const size = Math.min(entry.item.size, MAX32)
  return join(
    pack([4, 0x02014b50], [2, version], [2, version], [2, flags(entry)], [2, 0], [4, dosTime(entry.item.createdAt)],
      [4, crc], [4, size], [4, size], [2, name.length], [2, extra.length], [2, 0], [2, 0], [2, 0],
      [4, entry.item.kind === 'folder' ? 0x10 : 0], [4, Math.min(at, MAX32)]),
    name, extra,
  )
}

function ending(count: number, size: number, at: number): Uint8Array {
  const end = pack([4, 0x06054b50], [2, 0], [2, 0], [2, Math.min(count, MAX16)], [2, Math.min(count, MAX16)],
    [4, Math.min(size, MAX32)], [4, Math.min(at, MAX32)], [2, 0])
  if (count < MAX16 && size < MAX32 && at < MAX32) return end
  return join(
    pack([4, 0x06064b50], [8, 44], [2, 45], [2, 45], [4, 0], [4, 0], [8, count], [8, count], [8, size], [8, at]),
    pack([4, 0x07064b50], [4, 0], [8, at + size], [4, 1]),
    end,
  )
}

// --- Tải và gom ---

export interface Zip {
  // Lỗi hay tạm dừng thì gọi lại là làm tiếp từ đoạn cuối cùng đã khớp mã băm.
  run(onProgress: (done: number, files: number) => void, signal: AbortSignal): Promise<void>
  kept(): number
}

const GROUP = 100 // hỏi sổ một lượt cho ngần này file

export function zipInto(entries: Entry[], out: Sink): Zip {
  const index: Uint8Array[] = []
  let known = new Map<number, Part[]>()
  let position = 0 // đã ghi chắc chắn tới đâu trong gói
  let next = 0
  let current: { at: number; data: number; crc: number; cursor: Cursor } | undefined
  let done = 0 // byte của các file đã xong
  let files = 0

  async function put(bytes: Uint8Array): Promise<void> {
    out.begin(position)
    await out.write(bytes)
    out.commit()
    position += bytes.length
  }

  return {
    kept: () => done + (current?.cursor.bytes ?? 0),
    async run(onProgress, signal) {
      while (next < entries.length) {
        signal.throwIfAborted()
        const entry = entries[next]!
        const { item } = entry
        if (!current) {
          const at = position
          await put(fileHeader(entry))
          current = { at, data: position, crc: 0, cursor: { parts: 0, bytes: 0 } }
        }
        const file = current
        if (item.kind === 'file') {
          if (!known.has(item.id)) {
            known = await loadParts(entries.slice(next).map((e) => e.item).filter((i) => i.kind === 'file').slice(0, GROUP))
          }
          let crc = file.crc
          const sink: Sink = {
            begin(start) {
              crc = file.crc
              out.begin(file.data + start)
            },
            async write(chunk) {
              crc = crc32(chunk, crc)
              await out.write(chunk)
            },
            commit() {
              file.crc = crc
              out.commit()
            },
            async close() {},
            async abort() {},
          }
          await download(item, sink, (received) => onProgress(done + received, files), signal, file.cursor, known.get(item.id)).catch((error: Error) => {
            throw signal.aborted ? error : new Error(`${item.name}: ${error.message}`)
          })
        }
        position = file.data + item.size
        await put(fileFooter(entry, file.crc))
        index.push(indexLine(entry, file.crc, file.at))
        current = undefined
        next++
        if (item.kind === 'file') {
          done += item.size
          onProgress(done, ++files)
        }
      }
      const lines = join(...index)
      out.begin(position)
      await out.write(join(lines, ending(entries.length, lines.length, position)))
      out.commit()
      await out.close()
    },
  }
}
