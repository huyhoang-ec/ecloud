// Hàng đợi gửi và tải: mỗi chiều làm lần lượt từng file, có phần trăm và nút huỷ.
import { useSyncExternalStore } from 'react'
import { requestBackup } from './backup'
import { download, upload, type Sink } from './files'
import type { Item } from './item'

export interface Transfer {
  key: number
  direction: 'up' | 'down'
  name: string
  size: number
  done: number
  state: 'waiting' | 'running' | 'finished' | 'failed'
  error?: string
}

type Job = (onProgress: (done: number) => void, signal: AbortSignal) => Promise<void>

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
    await jobs.get(next.key)!((done) => change(next.key, { done }), controller.signal)
    change(next.key, { state: 'finished' })
  } catch (error) {
    change(next.key, { state: 'failed', error: (error as Error).message })
  }
  jobs.delete(next.key)
  controllers.delete(next.key)
  void pump(direction)
}

function add(direction: 'up' | 'down', name: string, size: number, job: Job): void {
  const key = ++lastKey
  jobs.set(key, job)
  set([...list, { key, direction, name, size, done: 0, state: 'waiting' }])
  void pump(direction)
}

export function addUpload(file: File, parentId: number, onSaved: (item: Item) => void): void {
  add('up', file.name, file.size, async (onProgress, signal) => {
    onSaved(await upload(file, parentId, onProgress, signal))
    uploaded = true
  })
}

export function addDownload(item: Item, openSink: () => Promise<Sink>): void {
  add('down', item.name, item.size, async (onProgress, signal) => download(item, await openSink(), onProgress, signal))
}

export function cancel(key: number): void {
  controllers.get(key)?.abort()
  if (list.find((t) => t.key === key)?.state === 'waiting') {
    jobs.delete(key)
    change(key, { state: 'failed', error: 'Đã huỷ' })
  }
}

export const isBusy = () => list.some((t) => t.state === 'waiting' || t.state === 'running')
export const clearFinished = () => set(list.filter((t) => t.state === 'waiting' || t.state === 'running'))

export const useTransfers = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => list,
  )

// Lỡ đóng trang khi đang gửi hoặc tải thì trình duyệt hỏi lại.
addEventListener('beforeunload', (event) => { if (isBusy()) event.preventDefault() })
