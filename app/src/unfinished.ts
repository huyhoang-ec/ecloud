// Nhớ các file đang gửi dở ngay trên thiết bị này, để gửi tiếp khi mạng hỏng hoặc lỡ đóng tab.
import { findByMessage, type Part } from './catalog'
import { currentChannel, removeMessages } from './telegram'

const DATABASE = 'edrive-uploads'
export const KEEP_DAYS = 7
const DAY = 24 * 60 * 60 * 1000

export interface SentPart extends Part {
  plain: string // mã băm trước khi mã hoá, để biết file có bị sửa từ lần trước hay không
}

export interface Unfinished {
  key: string
  name: string
  size: number
  parentId: number
  startedAt: number
  parts: SentPart[]
  thumb: number | null
  handle?: FileSystemFileHandle // vé để mở lại file, chỉ có trên Chrome và Edge
}

const prefix = () => `upload/${currentChannel()}/` // mỗi kênh là một kho riêng
export const keyOf = (file: { name: string; size: number }) => `${prefix()}${file.size}/${file.name}`

function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1)
    request.onupgradeneeded = () => request.result.createObjectStore('uploads', { keyPath: 'key' })
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function store<T>(mode: IDBTransactionMode, job: (uploads: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await database()
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction('uploads', mode)
      const request = job(transaction.objectStore('uploads'))
      transaction.oncomplete = () => resolve(request.result)
      transaction.onabort = () => reject(transaction.error)
    })
  } finally {
    db.close()
  }
}

const isFresh = (u: Unfinished) => Date.now() - u.startedAt < KEEP_DAYS * DAY

export const save = (upload: Unfinished) => store('readwrite', (s) => s.put(upload))
export const drop = (key: string) => store('readwrite', (s) => s.delete(key))
export const forgetAll = () => store('readwrite', (s) => s.clear())

export async function load(key: string): Promise<Unfinished | undefined> {
  const found = (await store('readonly', (s) => s.get(key))) as Unfinished | undefined
  return found && isFresh(found) ? found : undefined
}

export const sizeOf = (upload: Unfinished) => upload.parts.reduce((sum, p) => sum + p.size, 0)
export async function sentSize(key: string): Promise<number> {
  const upload = await load(key)
  return upload ? sizeOf(upload) : 0
}

// Mỗi file chỉ có một nơi được đụng tới tại một thời điểm, kể cả khi mở kho ở hai tab.
export const alone = <T>(key: string, job: () => Promise<T>, signal?: AbortSignal): Promise<T> =>
  navigator.locks.request(key, { signal }, job) as Promise<T>

// Những file của kho này còn dở, trừ file mà một tab khác đang gửi. Quá hạn thì quên luôn.
export async function listUnfinished(): Promise<Unfinished[]> {
  const all = (await store('readonly', (s) => s.getAll())) as Unfinished[]
  for (const old of all.filter((u) => !isFresh(u))) await drop(old.key)
  const busy = new Set((await navigator.locks.query()).held?.map((lock) => lock.name))
  return all.filter((u) => isFresh(u) && !busy.has(u.key) && u.key.startsWith(prefix()))
}

// Bỏ hẳn: xoá những gì đã gửi. Nếu sổ đang dùng các đoạn đó thì giữ nguyên.
export const discard = (key: string): Promise<void> =>
  alone(key, async () => {
    const upload = await load(key)
    if (!upload) return
    const recorded = upload.parts[0] && (await findByMessage(upload.parts[0].messageId))
    if (!recorded) {
      await removeMessages([...upload.parts.map((p) => p.messageId), ...(upload.thumb === null ? [] : [upload.thumb])])
    }
    await drop(key)
  })
