// Phát video ngay từ Telegram: xem tới đâu lấy và giải mã tới đó, tua được mà không cần tải hết.
import { loadParts } from './catalog'
import { unsealAt } from './crypto'
import { retry } from './files'
import { audioType, videoType, type Item } from './item'
import { rangeReader } from './telegram'

const WINDOW = 1024 * 1024 // mỗi lần hỏi Telegram 1 MB
const AHEAD = 3 // lấy trước vài khúc kế tiếp
const KEEP = 32 // số khúc giữ trong bộ nhớ, khúc lâu không dùng thì bỏ

type Bytes = Uint8Array<ArrayBuffer>
interface Video {
  type: string
  size: number
  read(start: number): Promise<Bytes> // từ vị trí start, dài tối đa WINDOW
  problem?: string // lỗi gần nhất khi lấy dữ liệu
}

const open = new Map<string, Video>()

async function openParts(item: Item, signal: AbortSignal): Promise<Video> {
  const windows = new Map<string, Promise<Uint8Array>>()
  let start = 0
  const parts = (await loadParts(item.id)).map((part) => {
    const from = start
    start += part.size
    const readRange = rangeReader(part.messageId, signal)

    const window = (index: number): Promise<Uint8Array> => {
      const key = `${part.no}/${index}`
      const data = windows.get(key) ?? retry('Lấy video', signal, () => readRange(index * WINDOW, WINDOW))
      windows.delete(key)
      windows.set(key, data) // đưa xuống cuối: vừa dùng xong
      data.catch(() => windows.delete(key))
      for (const old of windows.keys()) {
        if (windows.size <= KEEP) break
        windows.delete(old)
      }
      return data
    }

    // Lấy đúng các byte từ a đến trước b của bản nằm trên Telegram.
    const raw = async (a: number, b: number): Promise<Bytes> => {
      const first = Math.floor(a / WINDOW)
      const last = Math.floor((b - 1) / WINDOW)
      const pieces = Array.from({ length: last - first + 1 }, (_, i) => window(first + i))
      const out = new Uint8Array(b - a)
      for (const [i, piece] of (await Promise.all(pieces)).entries()) {
        const at = (first + i) * WINDOW
        out.set(piece.subarray(Math.max(0, a - at), Math.max(0, b - at)), Math.max(0, at - a))
        if (at + piece.length < Math.min(b, at + WINDOW)) throw new Error('dữ liệu bị thiếu')
      }
      return out
    }

    const read = item.encrypted ? unsealAt(raw, part.size) : raw
    return {
      from,
      size: part.size,
      async read(a: number): Promise<Bytes> {
        const index = Math.floor(a / WINDOW)
        const data = read(a, Math.min(part.size, (index + 1) * WINDOW))
        for (let i = index + 1; i <= index + AHEAD && i * WINDOW < part.size; i++) window(i).catch(() => {})
        return data
      },
    }
  })
  if (start !== item.size) throw new Error('Sổ thiếu thông tin các đoạn của file')
  return {
    type: videoType(item) ?? audioType(item)!,
    size: item.size,
    read: (at) => {
      const part = parts.findLast((p) => p.from <= at)!
      return part.read(at - part.from)
    },
  }
}

// Bảo Service Worker chuyển các yêu cầu /media/... của trang này về đây.
async function connect(): Promise<void> {
  const workers = navigator.serviceWorker
  if (!workers) throw new Error('trình duyệt này chưa hỗ trợ, hãy tải file về')
  await workers.register('/sw.js')
  const { active } = await workers.ready
  if (workers.controller) return
  // Vừa cài xong, hoặc trang được mở bằng Ctrl+F5, thì phải nhờ nó nhận trang này.
  await new Promise<void>((done, fail) => {
    setTimeout(() => fail(new Error('không mở được trình phát, hãy tải lại trang')), 10_000)
    workers.addEventListener('controllerchange', () => done(), { once: true })
    active!.postMessage('claim')
  })
}

navigator.serviceWorker?.addEventListener('message', async ({ data, ports }) => {
  const video = open.get(data.path)
  if (!video) return ports[0]!.postMessage(null)
  if (data.start >= video.size) return ports[0]!.postMessage({ size: video.size })
  const bytes = await video.read(data.start).catch((error: Error) => {
    video.problem = error.message
    return null
  })
  if (!bytes) return ports[0]!.postMessage(null)
  ports[0]!.postMessage({ data: bytes.buffer, size: video.size, type: video.type }, [bytes.buffer])
})
navigator.serviceWorker?.startMessages()

export interface Playable {
  url: string // địa chỉ để đưa vào thẻ video
  problem(): string | undefined // không phát được là vì lấy dữ liệu lỗi, hay vì trình duyệt
}

// signal bị huỷ thì ngừng lấy dữ liệu.
export async function openVideo(item: Item, signal: AbortSignal): Promise<Playable> {
  await connect()
  const video = await openParts(item, signal)
  const path = `/media/${crypto.randomUUID()}`
  open.set(path, video)
  signal.addEventListener('abort', () => open.delete(path))
  if (signal.aborted) open.delete(path)
  return { url: path, problem: () => video.problem }
}
