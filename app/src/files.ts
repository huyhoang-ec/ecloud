// Gửi và tải file: cắt thành đoạn, tính mã băm, thử lại khi lỗi. Các quy tắc từ bài 1 và bài 2.
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { addFile, CatalogError, findByMessage, loadParts, setThumb, type Part } from './catalog'
import { imageType, type Item } from './item'
import { explain, readPart, removeMessages, sendPart } from './telegram'

const PART_SIZE = 2000 * 1024 * 1024 // giới hạn của tài khoản Telegram thường, khoảng 2 GB
const MAX_RETRIES = 3

// Thử lại tối đa 3 lần. Bấm huỷ thì dừng ngay.
async function retry<T>(label: string, signal: AbortSignal | undefined, job: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      signal?.throwIfAborted()
      return await job()
    } catch (error) {
      if (signal?.aborted) throw new Error('Đã huỷ')
      if (attempt === MAX_RETRIES) throw new Error(`${label} thất bại sau ${MAX_RETRIES} lần thử lại: ${explain(error)}`)
      const seconds = (error as { seconds?: unknown }).seconds
      await new Promise((done) => setTimeout(done, (typeof seconds === 'number' ? seconds : 2) * 1000))
    }
  }
}

// --- Gửi ---

export async function upload(
  file: File,
  parentId: number,
  onProgress: (sent: number) => void,
  signal: AbortSignal,
): Promise<Item> {
  if (file.size === 0) throw new Error('File rỗng, không có gì để gửi')
  const parts: Part[] = []
  const sent: number[] = [] // mọi tin nhắn đã gửi, để dọn nếu thất bại

  try {
    for (let start = 0; start < file.size; start += PART_SIZE) {
      const slice = file.slice(start, start + PART_SIZE)
      const no = parts.length + 1
      const part = await retry(`Gửi đoạn ${no}`, signal, async () => {
        const hash = sha256.create()
        // Đọc từng mảnh nhỏ: đọc tới đâu tính mã băm và gửi tới đó.
        const data = slice.stream().pipeThrough(
          new TransformStream<Uint8Array, Uint8Array>({
            transform(chunk, controller) {
              hash.update(chunk)
              controller.enqueue(chunk)
            },
          }),
        )
        const messageId = await sendPart(data, slice.size, `${file.name}.part${no}`, (n) => onProgress(start + n), signal)
        sent.push(messageId)
        return { no, messageId, size: slice.size, hash: bytesToHex(hash.digest()) }
      })
      parts.push(part)
    }

    const thumb = file.type.startsWith('image/') ? await sendThumb(file).catch(() => null) : null
    if (thumb !== null) sent.push(thumb)
    return await addFile(parentId, file.name, file.size, thumb, parts)
  } catch (error) {
    if (error instanceof CatalogError) {
      // Mạng chập chờn: sổ có thể đã ghi xong dù báo lỗi. Hỏi lại sổ trước khi dọn, để khỏi xoá nhầm.
      const saved = await findByMessage(parts[0]!.messageId).catch(() => undefined)
      if (saved) return saved
      if (saved === undefined || !error.refused) throw error // chưa chắc chắn thì không xoá
    }
    if (sent.length > 0) await removeMessages(sent).catch(() => {})
    throw error
  }
}

// --- Ảnh thu nhỏ: cũng là một tin nhắn trong kênh ---

async function sendThumb(source: Blob): Promise<number> {
  const bitmap = await createImageBitmap(source)
  const scale = Math.min(1, 360 / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const context = canvas.getContext('2d')!
  context.fillStyle = 'white'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.imageSmoothingQuality = 'high'
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.8))
  if (!blob) throw new Error('không tạo được ảnh thu nhỏ')
  return sendPart(blob.stream(), blob.size, 'thumb.jpg')
}

export const addThumb = async (item: Item, source: Blob) => setThumb(item.id, await sendThumb(source))

// --- Tải về ---

// Nơi nhận dữ liệu. Chỉ close() mới tạo ra file hoàn chỉnh, abort() thì bỏ hết.
export interface Sink {
  begin(position: number): void // bắt đầu một đoạn, hoặc làm lại đoạn đó từ đầu
  write(chunk: Uint8Array): Promise<void>
  commit(): void // đoạn vừa rồi đã khớp mã băm
  close(): Promise<void>
  abort(): Promise<void>
}

// Giữ trong bộ nhớ trình duyệt, dùng cho ảnh xem trước và file nhỏ.
export function memorySink(type: string, onDone: (blob: Blob) => void): Sink {
  const parts: Blob[] = []
  let chunks: Uint8Array<ArrayBuffer>[] = []
  return {
    begin() { chunks = [] },
    async write(chunk) { chunks.push(new Uint8Array(chunk)) },
    commit() {
      parts.push(new Blob(chunks))
      chunks = []
    },
    async close() { onDone(new Blob(parts, { type })) },
    async abort() { parts.length = 0 },
  }
}

// Ghi thẳng ra ổ đĩa, dùng cho file lớn. Trình duyệt ghi vào file tạm, close() mới thành file thật.
export async function diskSink(handle: FileSystemFileHandle): Promise<Sink> {
  const isNew = (await handle.getFile()).size === 0
  const output = await handle.createWritable()
  let position = 0
  return {
    begin(start) { position = start },
    async write(chunk) {
      await output.write({ type: 'write', position, data: new Uint8Array(chunk) })
      position += chunk.length
    },
    commit() {},
    close: () => output.close(),
    async abort() {
      await output.abort()
      // Dọn file rỗng mà hộp thoại lưu vừa tạo ra. Không đụng tới file có sẵn của người dùng.
      if (isNew) await (handle as { remove?: () => Promise<void> }).remove?.()
    },
  }
}

export async function download(
  item: Item,
  sink: Sink,
  onProgress?: (received: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  try {
    const parts = await loadParts(item.id)
    if (parts.reduce((sum, p) => sum + p.size, 0) !== item.size) throw new Error('Sổ thiếu thông tin các đoạn của file')
    let start = 0
    for (const part of parts) {
      await retry(`Tải đoạn ${part.no}`, signal, async () => {
        const hash = sha256.create()
        let received = 0
        sink.begin(start)
        for await (const chunk of readPart(part.messageId, signal)) {
          received += chunk.length
          if (received > part.size) throw new Error('đoạn dài hơn dự kiến')
          hash.update(chunk)
          await sink.write(chunk)
          onProgress?.(start + received)
        }
        if (bytesToHex(hash.digest()) !== part.hash) throw new Error('mã băm không khớp')
      })
      sink.commit()
      start += part.size
    }
  } catch (error) {
    await sink.abort().catch(() => {})
    throw error
  }
  await sink.close()
}

// Ảnh để xem trước.
export async function openImage(item: Item, signal: AbortSignal): Promise<Blob> {
  let image: Blob | undefined
  await download(item, memorySink(imageType(item) ?? 'application/octet-stream', (blob) => { image = blob }), undefined, signal)
  return image!
}
