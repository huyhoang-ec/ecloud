// "Tấm vé" trỏ tới file trên máy (FileSystemFileHandle), để gửi tiếp sau khi đóng tab mà không phải chọn lại file.
// Chrome và Edge có, Firefox và Safari chưa có. Không có thì mọi thứ vẫn chạy, chỉ là phải chọn lại file.
import type { MouseEvent } from 'react'

type Handle = FileSystemFileHandle & { requestPermission?(options: { mode: 'read' }): Promise<PermissionState> }
type OpenPicker = (options: { multiple: boolean }) => Promise<Handle[]>

const handles = new WeakMap<File, Promise<Handle | undefined>>()

export const handleOf = (file: File): Promise<Handle | undefined> => handles.get(file) ?? Promise.resolve(undefined)

// Đặt vào onClick của ô chọn file: mở hộp chọn file loại có kèm vé, thay cho hộp mặc định.
export function pickFiles(event: MouseEvent<HTMLInputElement>, onFiles: (files: File[]) => void): void {
  const open = (window as { showOpenFilePicker?: OpenPicker }).showOpenFilePicker
  if (!open) return
  event.preventDefault()
  open({ multiple: event.currentTarget.multiple })
    .then((picked) => Promise.all(picked.map(async (handle) => {
      const file = await handle.getFile()
      handles.set(file, Promise.resolve(handle))
      return file
    })))
    .then(onFiles, () => {}) // người dùng bấm Huỷ
}

export const keepHandle = (file: File, handle: Promise<Handle | undefined>): void => void handles.set(file, handle)

// Lấy file từ một lần kéo thả. Phải gọi ngay trong lúc thả, chậm hơn là trình duyệt không cho nữa.
export function droppedFile(item: DataTransferItem): File {
  const file = item.getAsFile()!
  const handle = (item as { getAsFileSystemHandle?(): Promise<FileSystemHandle | null> }).getAsFileSystemHandle?.()
  if (handle) keepHandle(file, handle.then((h) => (h?.kind === 'file' ? (h as Handle) : undefined), () => undefined))
  return file
}

// Mở lại file bằng vé đã cất. Trình duyệt hỏi người dùng có cho đọc không. Đóng câu hỏi mà không trả lời thì trả về null.
export async function reopen(handle: Handle, size: number): Promise<File | null> {
  const allowed = await handle.requestPermission?.({ mode: 'read' })
  if (allowed === 'prompt') return null
  if (allowed === 'denied') throw new Error('Trình duyệt chưa cho đọc file này')
  const file = await handle.getFile().catch(() => {
    throw new Error('Không thấy file ở chỗ cũ')
  })
  if (file.size !== size) throw new Error('File đã bị sửa, hãy bỏ rồi gửi lại')
  handles.set(file, Promise.resolve(handle))
  return file
}
