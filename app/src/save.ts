// Chọn nơi lưu khi tải về. File nhỏ vào thư mục Downloads, file lớn thì ghi thẳng ra ổ đĩa.
import { diskSink, memorySink, type Sink } from './files'
import { numbered, type Item } from './item'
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

// Không ghi đè thứ có sẵn: 'anh.jpg' đã có thì lưu thành 'anh (1).jpg'.
async function fresh<T>(name: string, get: (name: string, options?: { create: true }) => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    const candidate = numbered(name, i)
    try {
      await get(candidate)
    } catch (error) {
      if ((error as Error).name === 'NotFoundError') return get(candidate, { create: true })
      if ((error as Error).name !== 'TypeMismatchError') throw error // file trùng tên với thư mục, hoặc ngược lại, thì thử tên khác
    }
  }
}
const newFile = (folder: FileSystemDirectoryHandle, name: string) => fresh(name, (n, options) => folder.getFileHandle(n, options))
const newFolder = (folder: FileSystemDirectoryHandle, name: string) => fresh(name, (n, options) => folder.getDirectoryHandle(n, options))

// Lưu cả thư mục ra máy, giữ nguyên các thư mục con, kể cả thư mục trống.
async function saveFolders(picked: Item[], all: Item[]): Promise<void> {
  if (!pickers.showDirectoryPicker) throw new Error('Trình duyệt này chưa lưu được cả thư mục, hãy dùng Chrome hoặc Edge trên máy tính')
  const root = await pickers.showDirectoryPicker({ mode: 'readwrite' })
  const children = Map.groupBy(all, (i) => i.parentId)

  async function save(item: Item, to: FileSystemDirectoryHandle): Promise<void> {
    if (item.kind === 'file') return addDownload(item, async () => diskSink(await newFile(to, item.name)))
    const folder = await newFolder(to, item.name)
    for (const child of children.get(item.id) ?? []) await save(child, folder)
  }
  for (const item of picked) await save(item, root)
}

// all: mọi thứ đang dùng trong kho, để biết trong thư mục có gì.
export async function saveItems(items: Item[], all: Item[]): Promise<void> {
  const big = items.reduce((sum, i) => sum + i.size, 0) > BIG
  try {
    if (items.some((i) => i.kind === 'folder')) {
      await saveFolders(items, all)
    } else if (big && items.length === 1 && pickers.showSaveFilePicker) {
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
