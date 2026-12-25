// Chọn nơi lưu khi tải về. File nhỏ vào thư mục Downloads, file lớn thì ghi thẳng ra ổ đĩa.
import { diskSink, memorySink, type Sink } from './files'
import type { Item } from './item'
import { addDownload } from './transfers'

const BIG = 200_000_000
const TOO_BIG_FOR_MEMORY = 1_500_000_000

// Chrome và Edge có, Firefox và Safari chưa có.
const pickers = window as unknown as {
  showSaveFilePicker?: (options: { suggestedName: string }) => Promise<FileSystemFileHandle>
  showDirectoryPicker?: (options: { mode: 'readwrite' }) => Promise<FileSystemDirectoryHandle>
}

function saveBlob(blob: Blob, name: string): void {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}

const inMemory = (item: Item) => async (): Promise<Sink> => {
  if (item.size > TOO_BIG_FOR_MEMORY) throw new Error('File quá lớn với trình duyệt này, hãy dùng Chrome hoặc Edge')
  return memorySink('application/octet-stream', (blob) => saveBlob(blob, item.name))
}

// Không ghi đè file có sẵn: 'anh.jpg' đã có thì lưu thành 'anh (1).jpg'.
async function newFile(folder: FileSystemDirectoryHandle, name: string): Promise<FileSystemFileHandle> {
  const dot = name.lastIndexOf('.') > 0 ? name.lastIndexOf('.') : name.length
  for (let i = 0; ; i++) {
    const candidate = i === 0 ? name : `${name.slice(0, dot)} (${i})${name.slice(dot)}`
    try {
      await folder.getFileHandle(candidate)
    } catch (error) {
      if ((error as Error).name === 'NotFoundError') return folder.getFileHandle(candidate, { create: true })
      if ((error as Error).name !== 'TypeMismatchError') throw error // trùng tên với một thư mục thì thử tên khác
    }
  }
}

export async function saveItems(items: Item[]): Promise<void> {
  const big = items.reduce((sum, i) => sum + i.size, 0) > BIG
  try {
    if (big && items.length === 1 && pickers.showSaveFilePicker) {
      const handle = await pickers.showSaveFilePicker({ suggestedName: items[0]!.name })
      addDownload(items[0]!, () => diskSink(handle))
    } else if (big && items.length > 1 && pickers.showDirectoryPicker) {
      const folder = await pickers.showDirectoryPicker({ mode: 'readwrite' })
      for (const item of items) addDownload(item, async () => diskSink(await newFile(folder, item.name)))
    } else {
      for (const item of items) addDownload(item, inMemory(item))
    }
  } catch (error) {
    if ((error as Error).name !== 'AbortError') throw error // người dùng bấm Huỷ thì thôi
  }
}
