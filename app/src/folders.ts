// Gửi cả thư mục: đọc cây thư mục trên máy, rồi dựng lại y như vậy trong kho.
import { createFolder } from './catalog'
import { droppedFile } from './handles'
import { numbered, type Item } from './item'

export interface Found {
  path: string[] // các thư mục chứa nó, từ ngoài vào trong
  file: File | null // null: chính là thư mục cuối trong path, có thể đang trống
}

export interface Placed {
  file: File
  folderId: number
  already: boolean // thư mục có sẵn trong kho đã có file cùng tên, cùng dung lượng
}

// File hệ điều hành tự sinh ra trong mỗi thư mục, không phải của người dùng.
const JUNK = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini'])

export async function readDrop(items: DataTransferItemList): Promise<Found[]> {
  // Trình duyệt chỉ cho xem danh sách này đúng lúc thả, nên phải lấy hết trước khi chờ bất cứ việc gì.
  const dropped = [...items].map((item) => {
    const entry = item.webkitGetAsEntry()
    return { entry, file: entry?.isFile ? droppedFile(item) : null } // file thả trực tiếp thì gửi tiếp được sau khi đóng tab
  })
  const found: Found[] = []

  async function visit(entry: FileSystemEntry, path: string[]): Promise<void> {
    if (entry.isFile) {
      if (JUNK.has(entry.name)) return
      const file = await new Promise<File>((done, fail) => (entry as FileSystemFileEntry).file(done, fail))
      found.push({ path, file })
      return
    }
    const inner = [...path, entry.name]
    found.push({ path: inner, file: null })
    const reader = (entry as FileSystemDirectoryEntry).createReader()
    for (;;) {
      // Mỗi lần chỉ được tối đa 100 mục, nên hỏi đến khi hết.
      const some = await new Promise<FileSystemEntry[]>((done, fail) => reader.readEntries(done, fail))
      if (some.length === 0) return
      for (const child of some) await visit(child, inner)
    }
  }

  for (const { entry, file } of dropped) {
    if (file) found.push({ path: [], file })
    else if (entry) await visit(entry, [])
  }
  return found
}

// Từ nút chọn thư mục. Cách này trình duyệt không cho biết các thư mục trống.
export const readPicked = (files: File[]): Found[] =>
  files.filter((f) => !JUNK.has(f.name)).map((file) => ({ path: file.webkitRelativePath.split('/').slice(0, -1), file }))

const clean = (name: string) => name.trim().normalize('NFC')

// Tạo các thư mục còn thiếu. Thư mục đã có thì dùng lại, nên gửi lần hai không sinh ra bản thứ hai.
// items: những gì đang có trong kho ngay lúc hỏi.
export async function placeFound(found: Found[], target: number, items: () => Item[], onFolder: (folder: Item) => void): Promise<Placed[]> {
  const here = (parentId: number, name: string) =>
    items().find((i) => i.parentId === parentId && i.deletedAt === null && i.name === clean(name))
  const made = new Map<string, number>()

  async function folderAt(path: string[]): Promise<number> {
    if (path.length === 0) return target
    const key = path.join('/')
    const known = made.get(key)
    if (known !== undefined) return known
    const parentId = await folderAt(path.slice(0, -1))
    const name = path.at(-1)!
    for (let copy = 0; ; copy++) {
      const old = here(parentId, numbered(name, copy))
      if (old?.kind === 'file') continue // đã có một file mang đúng tên này
      const folder = old ?? (await createFolder(parentId, numbered(name, copy)))
      if (!old) onFolder(folder)
      made.set(key, folder.id)
      return folder.id
    }
  }

  const placed: Placed[] = []
  for (const { path, file } of found) {
    const folderId = await folderAt(path)
    if (!file) continue
    const old = path.length > 0 ? here(folderId, file.name) : undefined
    placed.push({ file, folderId, already: old?.kind === 'file' && old.size === file.size })
  }
  return placed
}
