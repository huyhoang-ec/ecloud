// Hàng đợi gửi và tải, có phần trăm, tạm dừng và chạy tiếp.
// Mỗi chiều làm lần lượt từng file, riêng file nhỏ thì gửi vài file cùng lúc.
import { useSyncExternalStore } from 'react'
import { requestBackup } from './backup'
import { download, upload, type Cursor, type Sink } from './files'
import type { Item } from './item'
import { discard, keyOf, sentSize, sizeOf, type Unfinished } from './unfinished'
import { zipInto, type Entry, type Zip } from './zip'

export interface Transfer {
  key: number
  direction: 'up' | 'down'
  name: string
  size: number
  done: number
  state: 'waiting' | 'running' | 'paused' | 'finished' | 'failed'
  left?: number // còn khoảng bao nhiêu giây
  files?: { done: number; total: number } // gói zip: đã xong mấy file
  error?: string
  // Còn làm tiếp được. pick: tab cũ đã đóng, nên người dùng phải chọn lại file.
  resume?: 'retry' | 'pick'
  upload?: Unfinished
  uploadKey?: string
}

interface Job {
  run(onProgress: (done: number, files?: number) => void, signal: AbortSignal): Promise<void>
  kept(): Promise<number> // số byte đã chắc chắn xong, dừng lại cũng không phải làm lại
  discard(): Promise<unknown> // bỏ hẳn, dọn phần đã làm
}

let list: Transfer[] = []
let lastKey = 0
let uploaded = false // có file mới kể từ lần sao lưu sổ gần nhất
const jobs = new Map<number, Job>()
const controllers = new Map<number, AbortController>()
const pausing = new Set<number>() // đang dừng lại vì người dùng bấm tạm dừng
const listeners = new Set<() => void>()

function set(next: Transfer[]): void {
  list = next
  for (const listener of listeners) listener()
}

const change = (key: number, part: Partial<Transfer>) =>
  set(list.map((t) => (t.key === key ? { ...t, ...part } : t)))

// Ước lượng thời gian còn lại từ tốc độ vài giây gần đây.
function clock(size: number) {
  let from = { at: 0, done: 0 }
  let last = 0
  let speed = 0
  return (done: number): Partial<Transfer> => {
    const now = Date.now()
    const jumped = done < last || done - last > 8_000_000 // bỏ qua phần đã có sẵn, không phải tốc độ mạng
    last = done
    if (from.at === 0 || jumped) from = { at: now, done }
    const seconds = (now - from.at) / 1000
    if (seconds < 1.5) return { done }
    const current = (done - from.done) / seconds
    speed = speed === 0 ? current : speed * 0.7 + current * 0.3
    from = { at: now, done }
    return { done, left: speed > 0 ? (size - done) / speed : undefined }
  }
}

async function giveUp(key: number): Promise<void> {
  const job = jobs.get(key)
  jobs.delete(key)
  await job?.discard().catch(() => {}) // dọn chưa được thì file vẫn nằm trong danh sách gửi dở
}

const SMALL = 10_000_000
const TOGETHER = 3 // gửi dồn dập hơn thì dễ bị Telegram bắt chờ

// Bắt đầu các file kế tiếp, đến khi đủ số được chạy cùng lúc.
function pump(direction: 'up' | 'down'): void {
  for (;;) {
    const running = list.filter((t) => t.direction === direction && t.state === 'running')
    const next = list.find((t) => t.direction === direction && t.state === 'waiting')
    if (!next) {
      // Gửi xong cả đợt thì sao lưu sổ.
      if (direction === 'up' && running.length === 0 && uploaded) {
        uploaded = false
        void requestBackup()
      }
      return
    }
    const together = direction === 'up' && running.length < TOGETHER && [...running, next].every((t) => t.size <= SMALL)
    if (running.length > 0 && !together) return
    void run(next)
  }
}

async function run(next: Transfer): Promise<void> {
  const controller = new AbortController()
  controllers.set(next.key, controller)
  change(next.key, { state: 'running' })
  const job = jobs.get(next.key)!
  const tick = clock(next.size)
  try {
    await job.run((done, files) => change(next.key, {
      ...tick(done),
      ...(next.files && files !== undefined && { files: { ...next.files, done: files } }),
    }), controller.signal)
    jobs.delete(next.key)
    change(next.key, { state: 'finished' })
  } catch (error) {
    const resume = next.size > 0 ? 'retry' : undefined
    const done = await job.kept().catch(() => 0)
    if (pausing.has(next.key)) change(next.key, { state: 'paused', resume, done })
    else change(next.key, { state: 'failed', error: (error as Error).message, resume, done })
  }
  change(next.key, { left: undefined })
  pausing.delete(next.key)
  controllers.delete(next.key)
  pump(next.direction)
}

function add(direction: 'up' | 'down', name: string, size: number, job: Job, more: Partial<Transfer> = {}): void {
  const key = ++lastKey
  jobs.set(key, job)
  set([...list, { key, direction, name, size, done: 0, state: 'waiting', ...more }])
  pump(direction)
}

export function addUpload(file: File, parentId: number, onSaved: (item: Item) => void): void {
  const key = keyOf(file)
  set(list.filter((t) => !t.resume || t.uploadKey !== key)) // gửi lại đúng file đang dở thì dòng cũ thôi hiện
  add('up', file.name, file.size, {
    async run(onProgress, signal) {
      onSaved(await upload(file, parentId, onProgress, signal))
      uploaded = true
    },
    kept: () => sentSize(key),
    discard: () => discard(key),
  }, { uploadKey: key })
}

// Các file còn dở từ lần mở trước.
export function showUnfinished(uploads: Unfinished[]): void {
  const known = new Set(list.map((t) => t.uploadKey))
  for (const upload of uploads.filter((u) => !known.has(u.key))) {
    const key = ++lastKey
    const done = sizeOf(upload)
    jobs.set(key, { run: async () => {}, kept: async () => done, discard: () => discard(upload.key) })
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
    kept: async () => cursor.bytes,
    discard: async () => sink?.abort(),
  })
}

// Nhiều file và thư mục thành một gói zip, tính là một lần tải.
export function addZip(name: string, entries: Entry[], openSink: () => Promise<Sink>): void {
  const items = entries.map((e) => e.item).filter((i) => i.kind === 'file')
  let sink: Sink | undefined
  let zip: Zip | undefined
  add('down', name, items.reduce((sum, i) => sum + i.size, 0), {
    async run(onProgress, signal) {
      sink ??= await openSink()
      zip ??= zipInto(entries, sink)
      await zip.run(onProgress, signal)
    },
    kept: async () => zip?.kept() ?? 0,
    discard: async () => sink?.abort(),
  }, { files: { done: 0, total: items.length } })
}

// Giữ nguyên phần đã làm. File đang chạy thì dừng lại, file đang chờ thì thôi chờ.
export function pause(key: number): void {
  const transfer = list.find((t) => t.key === key)
  if (transfer?.state === 'waiting') change(key, { state: 'paused', resume: 'retry' })
  if (transfer?.state !== 'running' || !controllers.has(key)) return
  pausing.add(key)
  controllers.get(key)!.abort()
}

// Vé không dùng được nữa: chuyển sang chọn lại file, kèm lý do.
export function loseHandle(key: number, error: string): void {
  set(list.map((t) => (t.key === key && t.upload ? { ...t, error, upload: { ...t.upload, handle: undefined } } : t)))
}

export function resume(key: number): void {
  change(key, { state: 'waiting', error: undefined, resume: undefined })
  pump(list.find((t) => t.key === key)!.direction)
}

// Dừng các file đang chờ trước, để không file nào kịp chen vào chạy.
export function pauseAll(): void {
  for (const state of ['waiting', 'running']) {
    for (const t of list.filter((t) => t.state === state)) pause(t.key)
  }
}

export function resumeAll(): void {
  for (const t of list.filter((t) => t.state === 'paused')) resume(t.key)
}

// Bỏ hẳn một file đang dở: xoá cả phần đã làm.
export function drop(key: number): void {
  if (!list.find((t) => t.key === key)?.resume) return
  set(list.filter((t) => t.key !== key))
  void giveUp(key)
}

export const isActive = (t: Transfer) => t.state === 'waiting' || t.state === 'running'
// File tải về đang tạm dừng cũng tính, vì đóng trang là mất phần đã tải.
export const isBusy = () => list.some((t) => isActive(t) || (t.state === 'paused' && t.direction === 'down'))

export const clearFinished = () => set(list.filter((t) => isActive(t) || t.resume))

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
