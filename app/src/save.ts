// Chọn nơi lưu khi tải về. File nhỏ vào thư mục Downloads, file lớn thì ghi thẳng ra ổ đĩa.
import { diskSink, memorySink, type Sink } from './files'
import type { Item } from './item'
import { addDownload, addZip } from './transfers'
import { listEntries } from './zip'

const BIG = 200_000_000
const TOO_BIG_FOR_MEMORY = 1_500_000_000

// Chrome và Edge có, Firefox và Safari chưa có.
const pickers = window as unknown as {
  showSaveFilePicker?: (options: { suggestedName: string }) => Promise<FileSystemFileHandle>
}

function saveBlob(blob: Blob, name: string): void {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}

async function chooseSink(name: string, size: number, type: string): Promise<() => Promise<Sink>> {
  if (size > BIG && pickers.showSaveFilePicker) {
    const handle = await pickers.showSaveFilePicker({ suggestedName: name })
    return () => diskSink(handle)
  }
  if (size > TOO_BIG_FOR_MEMORY) throw new Error('Quá lớn với trình duyệt này, hãy dùng Chrome hoặc Edge')
  return async () => memorySink(type, (blob) => saveBlob(blob, name))
}

const today = () => new Date().toLocaleDateString('sv') // dạng 2026-12-26

// Một file thì tải như thường. Nhiều file hoặc có thư mục thì gom thành một gói zip.
// all: mọi thứ trong kho, để biết trong thư mục có gì.
export async function saveItems(items: Item[], all: Item[]): Promise<void> {
  const [first] = items
  if (!first) return
  try {
    if (items.length === 1 && first.kind === 'file') {
      return addDownload(first, await chooseSink(first.name, first.size, 'application/octet-stream'))
    }
    const entries = listEntries(items, all)
    const name = `${items.length === 1 ? first.name : `edrive ${today()}`}.zip`
    const size = entries.reduce((sum, e) => sum + e.item.size, 0)
    addZip(name, entries, await chooseSink(name, size, 'application/zip'))
  } catch (error) {
    if ((error as Error).name !== 'AbortError') throw error // người dùng bấm Huỷ thì thôi
  }
}
