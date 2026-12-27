// Nói chuyện với Telegram, ngay trong trình duyệt. Phiên đăng nhập chỉ nằm trên thiết bị này.
import { InputMedia, TelegramClient } from '@mtcute/web'

const CHANNEL = 'Kho ecloud'
const CHANNELS = [CHANNEL, 'Kho edrive'] // tên cũ của dự án, kho lập từ trước vẫn mang tên này
// Những tên 'edrive' còn lại trong code (kho trên trình duyệt, nhãn tạo chìa, bản sao lưu) phải giữ nguyên:
// đổi là mất phiên đăng nhập, không mở được file cũ và không tìm ra bản sao lưu.
const STORAGE = 'edrive' // tên kho IndexedDB chứa phiên đăng nhập
const PART_NAME = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.bin$/ // tên do secretName() đặt
const MAX_SILENCE = 10 * 60 * 1000 // Telegram im lặng quá 10 phút thì coi như lỗi

let tg: TelegramClient
let channel: number

export type Question = 'phone' | 'code' | 'password'

const KNOWN: Record<string, string> = {
  PHONE_NUMBER_INVALID: 'Số điện thoại chưa đúng',
  PHONE_CODE_EXPIRED: 'Mã đã hết hạn, hãy làm lại',
  API_ID_INVALID: 'API_ID hoặc API_HASH chưa đúng',
}

export function explain(error: unknown): string {
  const { text, seconds, message } = error as { text?: string; seconds?: number; message: string }
  if (seconds) return `Telegram bắt chờ ${Math.ceil(seconds / 60)} phút rồi mới cho thử lại`
  return KNOWN[text ?? ''] ?? message
}
export const isWrongApi = (error: unknown) => (error as { text?: string }).text === 'API_ID_INVALID'

// '0912 345 678' thành '+84912345678'
export function phoneNumber(text: string): string {
  const digits = text.replace(/[^\d+]/g, '')
  if (digits.startsWith('+')) return digits.replace(/^\+840/, '+84')
  return digits.startsWith('0') ? '+84' + digits.slice(1) : '+' + digits
}

// Đăng nhập nếu thiết bị này chưa đăng nhập. ask: hỏi người dùng một câu, kèm lỗi của lần trước.
export async function start(
  apiId: number,
  apiHash: string,
  ask: (question: Question, error: string) => Promise<string>,
): Promise<void> {
  tg = new TelegramClient({ apiId, apiHash, storage: STORAGE, disableUpdates: true })
  let error = ''
  const question = (q: Question) => async () => {
    const answer = await ask(q, error)
    error = ''
    return q === 'phone' ? phoneNumber(answer) : answer
  }
  for (;;) {
    try {
      await tg.start({
        phone: question('phone'),
        code: question('code'),
        password: question('password'),
        invalidCodeCallback: (type) => { error = type === 'code' ? 'Mã chưa đúng' : 'Mật khẩu chưa đúng' },
      })
      return
    } catch (e) {
      if (isWrongApi(e) || !(e as { text?: string }).text) {
        await tg.destroy()
        throw e
      }
      error = explain(e)
    }
  }
}

// Mở kênh riêng tư chứa file. Lần đầu tiên thì tạo mới.
export async function openChannel(id: number | null, save: (id: number) => Promise<void>): Promise<void> {
  if (id === null) {
    const chat = await tg.createChannel({
      title: CHANNEL,
      description: 'Chứa các đoạn file của ecloud. Đừng xoá tin nhắn ở đây.',
    })
    id = chat.id
    await save(id)
  } else {
    // Thiết bị mới chưa biết kênh này thì tìm trong danh sách trò chuyện.
    const known = await tg.resolvePeer(id).then(() => true, () => false)
    if (!known) {
      await tg.findDialogs(id).catch(() => {
        throw new Error('Tài khoản Telegram này không có kênh chứa file của kho')
      })
    }
  }
  channel = id
}

export function useChannel(id: number): void {
  channel = id
}

export interface BackupMessage {
  id: number
  name: string
  date: Date
}

// Các bản sao lưu của sổ trong một kênh, mới nhất trước.
export async function* backupsIn(channelId: number): AsyncGenerator<BackupMessage> {
  for await (const message of tg.iterHistory(channelId)) {
    const name = message.media?.type === 'document' ? message.media.fileName : null
    if (name?.startsWith('edrive-backup-')) yield { id: message.id, name, date: message.date }
  }
}

// Tài khoản này có kho cũ nào không? Trả về kho có bản sao lưu mới nhất.
export async function findStore(): Promise<(BackupMessage & { channelId: number }) | null> {
  let newest: (BackupMessage & { channelId: number }) | null = null
  for await (const { peer } of tg.iterDialogs()) {
    if (peer.type !== 'chat' || !CHANNELS.includes(peer.title) || !peer.isCreator) continue
    for await (const backup of backupsIn(peer.id)) {
      if (!newest || backup.date > newest.date) newest = { ...backup, channelId: peer.id }
      break
    }
  }
  return newest
}

export async function logOut(): Promise<void> {
  await tg?.logOut().catch(() => {})
  await tg?.destroy().catch(() => {})
  indexedDB.deleteDatabase(STORAGE)
}

// Đồng hồ báo động: mỗi lần có tiến triển thì gọi alive() để đếm lại từ đầu.
function watchdog(outer?: AbortSignal) {
  const controller = new AbortController()
  const { promise: failed, reject } = Promise.withResolvers<never>()
  failed.catch(() => {})
  const fail = (error: Error) => {
    reject(error)
    controller.abort(error)
  }
  const cancel = () => fail(new DOMException('Đã huỷ', 'AbortError'))
  if (outer?.aborted) cancel()
  outer?.addEventListener('abort', cancel)

  let timer: ReturnType<typeof setTimeout> | undefined
  const alive = () => {
    clearTimeout(timer)
    timer = setTimeout(() => fail(new Error('Telegram không phản hồi')), MAX_SILENCE)
  }
  alive()
  return {
    alive,
    signal: controller.signal,
    race: <T,>(job: Promise<T>) => Promise.race([job, failed]),
    stop() {
      clearTimeout(timer)
      outer?.removeEventListener('abort', cancel)
      controller.abort()
    },
  }
}

export async function sendPart(
  data: ReadableStream<Uint8Array>,
  size: number,
  name: string,
  onProgress?: (sent: number) => void,
  signal?: AbortSignal,
): Promise<number> {
  const dog = watchdog(signal)
  try {
    const file = await dog.race(
      tg.uploadFile({
        file: data,
        fileSize: size,
        fileName: name,
        fileMime: 'application/octet-stream',
        abortSignal: dog.signal,
        progressCallback: (sent) => {
          dog.alive()
          onProgress?.(sent)
        },
      }),
    )
    dog.alive()
    const message = await dog.race(tg.sendMedia(channel, InputMedia.document(file), { silent: true }))
    return message.id
  } finally {
    dog.stop()
  }
}

export async function* readPart(messageId: number, signal?: AbortSignal): AsyncGenerator<Uint8Array> {
  const dog = watchdog(signal)
  try {
    const [message] = await dog.race(tg.getMessages(channel, messageId))
    if (message?.media?.type !== 'document') throw new Error('không tìm thấy dữ liệu trên Telegram')
    const reader = tg.downloadAsStream(message.media, { abortSignal: dog.signal }).getReader()
    for (;;) {
      const { done, value } = await dog.race(reader.read())
      if (done) return
      dog.alive()
      yield value
    }
  } finally {
    dog.stop()
  }
}

// Đọc nhiều file nhỏ (ảnh thu nhỏ) một lượt, tối đa 100.
export async function readSmall(messageIds: number[], onRead: (id: number, data: Uint8Array | null) => void) {
  const messages = await tg.getMessages(channel, messageIds)
  const queue = messageIds.map((id, i) => ({ id, media: messages[i]?.media }))
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const { id, media } = next
      const data = media?.type === 'document' ? await tg.downloadAsBuffer(media).catch(() => null) : null
      onRead(id, data)
    }
  }
  await Promise.all([worker(), worker(), worker()])
}

// Đọc một khúc bất kỳ của một đoạn, mỗi lần tối đa 1 MB.
export function rangeReader(messageId: number, signal: AbortSignal) {
  const find = async () => {
    const [message] = await tg.getMessages(channel, messageId)
    if (message?.media?.type !== 'document') throw new Error('không tìm thấy dữ liệu trên Telegram')
    return message.media
  }
  let file: ReturnType<typeof find> | undefined
  return async (offset: number, limit: number): Promise<Uint8Array> => {
    file ??= find()
    try {
      const location = await file
      return await tg.downloadChunk({ location, dcId: location.dcId, offset, limit, abortSignal: signal })
    } catch (error) {
      file = undefined // địa chỉ file có hạn dùng, nên lỗi thì lần sau hỏi lại
      throw error
    }
  }
}

// Trong các tin nhắn này, những cái nào còn nằm trên Telegram?
export async function stillThere(ids: number[]): Promise<Set<number>> {
  const found = new Set<number>()
  for (let i = 0; i < ids.length; i += 100) {
    for (const message of await tg.getMessages(channel, ids.slice(i, i + 100))) {
      if (message?.media?.type === 'document') found.add(message.id)
    }
  }
  return found
}

// Các đoạn do ecloud gửi trước một thời điểm. Chỉ nhận đúng kiểu tên ngẫu nhiên của ecloud,
// nên không bao giờ đụng tới thứ bạn tự gửi vào kênh hay bản sao lưu sổ.
export async function partsBefore(time: number): Promise<{ id: number; size: number }[]> {
  const found: { id: number; size: number }[] = []
  for await (const { id, date, media } of tg.iterHistory(channel)) {
    if (media?.type !== 'document' || !PART_NAME.test(media.fileName ?? '')) continue
    if (date.getTime() < time) found.push({ id, size: media.fileSize ?? 0 })
  }
  return found
}

export const currentChannel = () => channel

export async function removeMessages(ids: number[]): Promise<void> {
  for (let i = 0; i < ids.length; i += 100) await tg.deleteMessagesById(channel, ids.slice(i, i + 100))
}
