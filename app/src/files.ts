// Gửi và tải file: cắt thành đoạn, mã hoá, tính mã băm của bản đã mã hoá, thử lại khi lỗi.
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { addFile, CatalogError, findByMessage, loadParts, setThumb, type Part } from './catalog'
import { seal, sealedSize, unseal, type Source } from './crypto'
import { imageType, numbered, type Item } from './item'
import { explain, readPart, removeMessages, sendPart } from './telegram'

const PART_SIZE = 1999 * 1024 * 1024 // Telegram nhận tối đa 2000 MB, chừa chỗ cho phần mã hoá thêm vào
const MAX_RETRIES = 3

// Thử lại tối đa 3 lần. Bấm huỷ thì dừng ngay.
export async function retry<T>(label: string, signal: AbortSignal | undefined, job: () => Promise<T>): Promise<T> {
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

// Tính mã băm của dữ liệu đi ngang qua.
async function* hashing(source: Source, hash: { update(data: Uint8Array): unknown }): AsyncGenerator<Uint8Array> {
  for await (const chunk of source) {
    hash.update(chunk)
    yield chunk
  }
}

async function* read(stream: ReadableStream<Uint8Array>): AsyncGenerator<Uint8Array> {
  const reader = stream.getReader()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return
      yield value
    }
  } finally {
    await reader.cancel()
  }
}

function toStream(source: AsyncGenerator<Uint8Array>): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await source.next()
      if (done) controller.close()
      else controller.enqueue(value)
    },
    async cancel() { await source.return(undefined) },
  })
}

// Tên trên Telegram là dãy ngẫu nhiên, để tên file không lộ ra ở đó.
const secretName = () => crypto.randomUUID() + '.bin'

// Mã hoá rồi gửi một dữ liệu nhỏ nằm trọn trong bộ nhớ.
export const sendSealed = (data: Blob, purpose: 'part' | 'backup', name: string) =>
  sendPart(toStream(seal(read(data.stream()), data.size, purpose)), sealedSize(data.size), name)

// --- Gửi ---

// Ghi file vào sổ. Trùng tên thì thêm (1), (2)... cho đến khi được.
async function record(file: File, parentId: number, thumb: number | null, parts: Part[]): Promise<Item> {
  for (let copy = 0; ; copy++) {
    try {
      return await addFile(parentId, numbered(file.name, copy), file.size, thumb, parts)
    } catch (error) {
      // Mạng chập chờn: sổ có thể đã ghi xong dù báo lỗi, nên hỏi lại sổ trước khi làm gì tiếp.
      const saved = await findByMessage(parts[0]!.messageId).catch(() => undefined)
      if (saved) return saved
      const { message, refused, code } = error as CatalogError
      if (saved === undefined || !refused) throw new CatalogError(message, false)
      if (code !== '23505') throw error
    }
  }
}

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
        // Đọc từng mảnh nhỏ: đọc tới đâu mã hoá, tính mã băm và gửi tới đó.
        const data = toStream(hashing(seal(read(slice.stream()), slice.size), hash))
        const progress = (n: number) => onProgress(start + Math.min(n, slice.size))
        const messageId = await sendPart(data, sealedSize(slice.size), secretName(), progress, signal)
        sent.push(messageId)
        return { no, messageId, size: slice.size, hash: bytesToHex(hash.digest()) }
      })
      parts.push(part)
    }

    const thumb = file.type.startsWith('image/') ? await sendThumb(file).catch(() => null) : null
    if (thumb !== null) sent.push(thumb)
    return await record(file, parentId, thumb, parts)
  } catch (error) {
    // Chưa chắc sổ đã ghi hay chưa thì không xoá, để khỏi mất file.
    const unsure = error instanceof CatalogError && !error.refused
    if (!unsure && sent.length > 0) await removeMessages(sent).catch(() => {})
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
  return sendSealed(blob, 'part', secretName())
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
        const data = hashing(readPart(part.messageId, signal), hash)
        for await (const chunk of item.encrypted ? unseal(data, part.size) : data) {
          received += chunk.length
          if (received > part.size) throw new Error('đoạn dài hơn dự kiến')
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
