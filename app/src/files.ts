// Gửi và tải file: cắt thành đoạn, mã hoá, tính mã băm của bản đã mã hoá, thử lại khi lỗi.
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { addFile, CatalogError, findByMessage, loadParts, setThumb, type Part } from './catalog'
import { seal, sealedSize, unseal, type Source } from './crypto'
import { handleOf } from './handles'
import { imageType, numbered, videoType, type Item } from './item'
import { explain, readPart, removeMessages, sendPart, stillThere } from './telegram'
import { alone, drop, keyOf, load, save, type SentPart, type Unfinished } from './unfinished'

const PART_SIZE = 32 * 1024 * 1024 // đoạn nhỏ thì bị ngắt giữa chừng cũng chỉ phải gửi lại ít
const MAX_RETRIES = 3

// Đợi đến khi máy có mạng, hoặc đến khi bấm huỷ.
const online = (signal?: AbortSignal) =>
  new Promise<void>((done) => {
    if (navigator.onLine || signal?.aborted) return done()
    addEventListener('online', () => done(), { once: true })
    signal?.addEventListener('abort', () => done(), { once: true })
  })

// Thử lại tối đa 3 lần. Bấm huỷ thì dừng ngay. Mất mạng thì đợi, không tính là một lần thử.
export async function retry<T>(label: string, signal: AbortSignal | undefined, job: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      signal?.throwIfAborted()
      return await job()
    } catch (error) {
      if (signal?.aborted) throw new Error('Đã huỷ')
      if (!navigator.onLine) {
        await online(signal)
        attempt--
        continue
      }
      if (attempt === MAX_RETRIES) throw new Error(`${label} thất bại sau ${MAX_RETRIES} lần thử lại: ${explain(error)}`)
      const seconds = (error as { seconds?: unknown }).seconds
      await new Promise<void>((done) => {
        setTimeout(done, (typeof seconds === 'number' ? seconds : 2) * 1000)
        signal?.addEventListener('abort', () => done(), { once: true }) // bấm dừng thì thôi chờ
      })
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

// Đoạn đã gửi được ghi nhớ ngay, nên lỗi hay đóng tab thì lần sau chỉ gửi phần còn thiếu.
export function upload(
  file: File,
  parentId: number,
  onProgress: (sent: number) => void,
  signal: AbortSignal,
): Promise<Item> {
  const key = keyOf(file)
  return alone(key, () => send(key, file, parentId, onProgress, signal), signal)
}

const slices = (file: File) =>
  Array.from({ length: Math.ceil(file.size / PART_SIZE) }, (_, i) => file.slice(i * PART_SIZE, (i + 1) * PART_SIZE))

const digest = async (data: Blob) =>
  bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', await data.arrayBuffer())))

const matches = async (part: SentPart | undefined, slice: Blob) =>
  part?.size === slice.size && part.plain === (await digest(slice))

async function send(
  key: string,
  file: File,
  parentId: number,
  onProgress: (sent: number) => void,
  signal: AbortSignal,
): Promise<Item> {
  if (file.size === 0) throw new Error('File rỗng, không có gì để gửi')
  const pieces = slices(file)
  let last = await load(key).catch(() => undefined)

  // Lần trước có thể đã ghi sổ xong mà trang không kịp biết. Các đoạn đó đã có chủ, không được dùng lại cho file khác.
  const recorded = last?.parts[0] && (await findByMessage(last.parts[0].messageId))
  if (recorded) {
    let same = recorded.deletedAt === null && last!.parts.length === pieces.length
    for (let i = 0; same && i < pieces.length; i++) same = await matches(last!.parts[i], pieces[i]!)
    await drop(key)
    if (same) return recorded
    last = undefined
  }

  const before = last ? [...last.parts.map((p) => p.messageId), ...(last.thumb === null ? [] : [last.thumb])] : []
  const there = await stillThere(before)
  const now: Unfinished = { key, name: file.name, size: file.size, parentId, startedAt: last?.startedAt ?? Date.now(), parts: [], thumb: null, handle: await handleOf(file) }
  // Cửa sổ ẩn danh có thể không cất được vé, nên thử lại không kèm vé. Vẫn không được thì cứ gửi bình thường.
  const remember = () => save(now).catch(() => save({ ...now, handle: undefined })).catch(() => {})
  let reused = 0
  if (!last) await remember() // ghi ngay từ đầu, để tab đóng sớm thì lần sau vẫn thấy file này còn dở

  for (const [i, slice] of pieces.entries()) {
    if (signal.aborted) throw new Error('Đã huỷ')
    const start = i * PART_SIZE
    const no = i + 1
    const old = last?.parts[i]
    const plain = await retry(`Đọc đoạn ${no}`, signal, () => digest(slice))
    if (old && there.has(old.messageId) && old.size === slice.size && old.plain === plain) {
      now.parts.push(old)
      reused++
      onProgress(start + slice.size)
      continue
    }
    const part = await retry(`Gửi đoạn ${no}`, signal, async () => {
      const hash = sha256.create()
      // Đọc từng mảnh nhỏ: đọc tới đâu mã hoá, tính mã băm và gửi tới đó.
      const data = toStream(hashing(seal(read(slice.stream()), slice.size), hash))
      const progress = (n: number) => onProgress(start + Math.min(n, slice.size))
      const messageId = await sendPart(data, sealedSize(slice.size), secretName(), progress, signal)
      return { no, messageId, size: slice.size, hash: bytesToHex(hash.digest()), plain }
    })
    now.parts.push(part)
    await remember()
  }

  if (last?.thumb && there.has(last.thumb) && reused === pieces.length) now.thumb = last.thumb
  else now.thumb = await makeThumb(file).catch(() => null)
  await remember()
  if (signal.aborted) throw new Error('Đã huỷ')

  await online(signal)
  const item = await record(file, parentId, now.thumb, now.parts.map(({ plain, ...part }) => part))
  await drop(key).catch(() => {})

  // File đã bị sửa từ lần trước: dọn các đoạn cũ không còn dùng.
  const used = new Set([...now.parts.map((p) => p.messageId), now.thumb])
  const stale = before.filter((id) => !used.has(id))
  if (stale.length > 0) await removeMessages(stale).catch(() => {})
  return item
}

// --- Ảnh thu nhỏ: cũng là một tin nhắn trong kênh ---

// Lấy một khung hình gần đầu video.
async function videoFrame(file: File): Promise<ImageBitmap> {
  const video = document.createElement('video')
  const url = URL.createObjectURL(file)
  const happens = (name: string) =>
    new Promise((done, fail) => {
      video.addEventListener(name, done, { once: true })
      video.addEventListener('error', fail, { once: true })
      setTimeout(() => fail(new Error('video không mở được')), 10_000)
    })
  try {
    video.muted = true
    video.preload = 'auto'
    const loaded = happens('loadeddata')
    video.src = url
    await loaded
    const moved = happens('seeked')
    video.currentTime = Math.min(1, video.duration / 4 || 0)
    await moved
    return await createImageBitmap(video)
  } finally {
    video.removeAttribute('src')
    video.load()
    URL.revokeObjectURL(url)
  }
}

async function makeThumb(file: File): Promise<number | null> {
  if (videoType(file)) return sendThumb(await videoFrame(file))
  return file.type.startsWith('image/') ? sendThumb(file) : null
}

async function sendThumb(source: Blob | ImageBitmap): Promise<number> {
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

// Đã tải xong bao nhiêu đoạn, để tải tiếp từ đó.
export interface Cursor {
  parts: number
  bytes: number
}

// Lỗi thì sink vẫn mở, gọi lại với cùng sink và cursor là tải tiếp. Không tải nữa thì phải gọi sink.abort().
export async function download(
  item: Item,
  sink: Sink,
  onProgress?: (received: number) => void,
  signal?: AbortSignal,
  cursor: Cursor = { parts: 0, bytes: 0 },
): Promise<void> {
  const parts = await loadParts(item.id)
  if (parts.reduce((sum, p) => sum + p.size, 0) !== item.size) throw new Error('Sổ thiếu thông tin các đoạn của file')
  for (const part of parts.slice(cursor.parts)) {
    await retry(`Tải đoạn ${part.no}`, signal, async () => {
      const hash = sha256.create()
      let received = 0
      sink.begin(cursor.bytes)
      const data = hashing(readPart(part.messageId, signal), hash)
      for await (const chunk of item.encrypted ? unseal(data, part.size) : data) {
        received += chunk.length
        if (received > part.size) throw new Error('đoạn dài hơn dự kiến')
        await sink.write(chunk)
        onProgress?.(cursor.bytes + received)
      }
      if (bytesToHex(hash.digest()) !== part.hash) throw new Error('mã băm không khớp')
    })
    sink.commit()
    cursor.parts++
    cursor.bytes += part.size
  }
  await sink.close()
}

// Ảnh để xem trước.
export async function openImage(item: Item, signal: AbortSignal): Promise<Blob> {
  let image: Blob | undefined
  await download(item, memorySink(imageType(item) ?? 'application/octet-stream', (blob) => { image = blob }), undefined, signal)
  return image!
}
