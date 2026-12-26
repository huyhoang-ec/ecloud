// Hàng đợi gửi và tải: mỗi chiều làm lần lượt từng file, có phần trăm, nút huỷ và nút làm tiếp.
import { useSyncExternalStore } from 'react'
import { requestBackup } from './backup'
import { download, upload, type Cursor, type Sink } from './files'
import type { Item } from './item'
import { discard, keyOf, type Unfinished } from './unfinished'

export interface Transfer {
  key: number
  direction: 'up' | 'down'
  name: string
  size: number
  done: number
  state: 'waiting' | 'running' | 'finished' | 'failed'
  error?: string
  // Còn làm tiếp được. pick: tab cũ đã đóng, nên người dùng phải chọn lại file.
  resume?: 'retry' | 'pick'
  upload?: Unfinished
  uploadKey?: string
}

interface Job {
  run(onProgress: (done: number) => void, signal: AbortSignal): Promise<void>
  discard(): Promise<unknown> // bỏ hẳn, dọn phần đã làm
}

let list: Transfer[] = []
let lastKey = 0
let uploaded = false // có file mới kể từ lần sao lưu sổ gần nhất
const jobs = new Map<number, Job>()
const controllers = new Map<number, AbortController>()
const listeners = new Set<() => void>()

function set(next: Transfer[]): void {
  list = next
  for (const listener of listeners) listener()
}

const change = (key: number, part: Partial<Transfer>) =>
  set(list.map((t) => (t.key === key ? { ...t, ...part } : t)))

async function giveUp(key: number): Promise<void> {
  const job = jobs.get(key)
  jobs.delete(key)
  await job?.discard().catch(() => {}) // dọn chưa được thì file vẫn nằm trong danh sách gửi dở
}

async function pump(direction: 'up' | 'down'): Promise<void> {
  if (list.some((t) => t.direction === direction && t.state === 'running')) return
  const next = list.find((t) => t.direction === direction && t.state === 'waiting')
  if (!next) {
    // Gửi xong cả đợt thì sao lưu sổ.
    if (direction === 'up' && uploaded) {
      uploaded = false
      void requestBackup()
    }
    return
  }
  const controller = new AbortController()
  controllers.set(next.key, controller)
  change(next.key, { state: 'running' })
  try {
    await jobs.get(next.key)!.run((done) => change(next.key, { done }), controller.signal)
    jobs.delete(next.key)
    change(next.key, { state: 'finished' })
  } catch (error) {
    if (controller.signal.aborted) await giveUp(next.key)
    const resume = !controller.signal.aborted && next.size > 0 ? 'retry' : undefined
    change(next.key, { state: 'failed', error: (error as Error).message, resume })
  }
  controllers.delete(next.key)
  void pump(direction)
}

function add(direction: 'up' | 'down', name: string, size: number, job: Job, uploadKey?: string): void {
  const key = ++lastKey
  jobs.set(key, job)
  set([...list, { key, direction, name, size, done: 0, state: 'waiting', uploadKey }])
  void pump(direction)
}

export function addUpload(file: File, parentId: number, onSaved: (item: Item) => void): void {
  const key = keyOf(file)
  set(list.filter((t) => !t.resume || t.uploadKey !== key)) // gửi lại đúng file đang dở thì dòng cũ thôi hiện
  add('up', file.name, file.size, {
    async run(onProgress, signal) {
      onSaved(await upload(file, parentId, onProgress, signal))
      uploaded = true
    },
    discard: () => discard(key),
  }, key)
}

// Các file còn dở từ lần mở trước.
export function showUnfinished(uploads: Unfinished[]): void {
  const known = new Set(list.map((t) => t.uploadKey))
  for (const upload of uploads.filter((u) => !known.has(u.key))) {
    const key = ++lastKey
    const done = upload.parts.reduce((sum, p) => sum + p.size, 0)
    jobs.set(key, { run: async () => {}, discard: () => discard(upload.key) })
    set([...list, { key, direction: 'up', name: upload.name, size: upload.size, done, state: 'failed', resume: 'pick', upload, uploadKey: upload.key }])
  }
}

export function addDownload(item: Item, openSink: () => Promise<Sink>): void {
  const cursor: Cursor = { parts: 0, bytes: 0 }
  let sink: Sink | undefined
  add('down', item.name, item.size, {
    async run(onProgress, signal) {
      sink ??= await openSink()
      await download(item, sink, onProgress, signal, cursor)
    },
    discard: async () => sink?.abort(),
  })
}

export function resume(key: number): void {
  change(key, { state: 'waiting', error: undefined, resume: undefined })
  void pump(list.find((t) => t.key === key)!.direction)
}

export function cancel(key: number): void {
  controllers.get(key)?.abort()
  const transfer = list.find((t) => t.key === key)
  if (transfer?.state === 'waiting' || transfer?.resume) {
    change(key, { state: 'failed', error: 'Đã huỷ', resume: undefined, upload: undefined })
    void giveUp(key)
  }
}

const isActive = (t: Transfer) => t.state === 'waiting' || t.state === 'running'
export const isBusy = () => list.some(isActive)

// Đóng bảng: file tải dở thì bỏ, còn file gửi dở vẫn được nhớ để hiện lại ở lần mở sau.
export function clearFinished(): void {
  for (const t of list.filter((t) => !isActive(t))) {
    if (t.direction === 'down') void giveUp(t.key)
    jobs.delete(t.key)
  }
  set(list.filter(isActive))
}

const listen = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export const useTransfers = () => useSyncExternalStore(listen, () => list)

const watchNetwork = (listener: () => void) => {
  addEventListener('online', listener)
  addEventListener('offline', listener)
  return () => {
    removeEventListener('online', listener)
    removeEventListener('offline', listener)
  }
}
export const useOnline = () => useSyncExternalStore(watchNetwork, () => navigator.onLine)

// Lỡ đóng trang khi đang gửi hoặc tải thì trình duyệt hỏi lại.
addEventListener('beforeunload', (event) => { if (isBusy()) event.preventDefault() })
