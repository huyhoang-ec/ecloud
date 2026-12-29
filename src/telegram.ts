// Nói chuyện với Telegram. Phiên đăng nhập chỉ nằm trên máy này.
import { createHash, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { ReadableStream } from 'node:stream/web'
import { InputMedia, TelegramClient } from '@mtcute/node'
import type { Safety } from './advice.ts'
import { seal, sealedSize, type Purpose } from './crypto.ts'
import { HOME } from './secrets.ts'

const CHANNEL = 'Kho ecloud'
export const SESSION = join(HOME, 'edrive.session') // tên cũ của dự án, đổi là phải đăng nhập lại
const BACKUP = 'ecloud-backup-' // mọi bản sao lưu của sổ đều mang tên bắt đầu như vậy
const DEPTH = 5000 // sổ được sao lưu thường xuyên, nên bản mới nhất luôn ở gần đầu kênh
const MAX_SILENCE = 10 * 60 * 1000 // Telegram im lặng quá 10 phút thì coi như lỗi
const RETRIES = 3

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

// Thử lại tối đa 3 lần. Telegram bắt chờ bao lâu thì chờ đủ bấy lâu.
export async function retry<T>(label: string, job: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await job()
    } catch (error) {
      if (attempt === RETRIES) throw new Error(`${label} thất bại sau ${RETRIES} lần thử lại: ${explain(error)}`)
      const seconds = (error as { seconds?: unknown }).seconds
      await new Promise((done) => setTimeout(done, (typeof seconds === 'number' ? seconds : 2) * 1000))
    }
  }
}

// Đăng nhập nếu máy này chưa đăng nhập. ask: hỏi người dùng một câu, kèm lỗi của lần trước.
export async function start(
  apiId: number,
  apiHash: string,
  ask: (question: Question, error: string) => Promise<string>,
): Promise<void> {
  tg = new TelegramClient({ apiId, apiHash, storage: SESSION, disableUpdates: true })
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

// Tạo kênh riêng tư để chứa file.
export async function createChannel(): Promise<number> {
  const chat = await tg.createChannel({
    title: CHANNEL,
    description: 'Chứa các đoạn file của ecloud. Đừng xoá tin nhắn ở đây.',
  })
  return (channel = chat.id)
}

export async function openChannel(id: number): Promise<void> {
  // Máy mới, hoặc vừa đổi sang tài khoản dự phòng, thì chưa vào được kênh ngay: tìm trong danh sách trò chuyện.
  const known = await tg.getChat(id).then(() => true, () => false)
  if (!known) {
    await tg.findDialogs(id).catch(() => {
      throw new Error('Tài khoản Telegram này không có kênh chứa file của kho')
    })
  }
  channel = id
}

export interface BackupMessage {
  id: number
  name: string
  date: Date
}

export const backupName = (check: string) => `${BACKUP}${check}.bin`

// Các bản sao lưu của sổ trong một kênh, mới nhất trước.
export async function* backupsIn(channelId: number): AsyncGenerator<BackupMessage> {
  for await (const message of tg.iterHistory(channelId, { limit: DEPTH })) {
    const name = message.media?.type === 'document' ? message.media.fileName : null
    if (name?.startsWith(BACKUP)) yield { id: message.id, name, date: message.date }
  }
}

export type FoundStore = BackupMessage & { channelId: number }

// Các kho tài khoản này vào được, mới nhất trước. Nhận ra kho nhờ bản sao lưu bên trong, nên đổi tên kênh cũng không sao.
// Tính cả kênh mà tài khoản chỉ là quản trị viên, để tài khoản dự phòng cũng mở được kho.
export async function findStores(): Promise<FoundStore[]> {
  const found: FoundStore[] = []
  for await (const { peer } of tg.iterDialogs()) {
    if (peer.type !== 'chat' || peer.chatType !== 'channel' || !(peer.isCreator || peer.isAdmin)) continue
    for await (const backup of backupsIn(peer.id)) {
      found.push({ ...backup, channelId: peer.id })
      break
    }
  }
  return found.sort((a, b) => b.date.getTime() - a.date.getTime())
}

export async function safety(): Promise<Safety> {
  const [password, admins] = await Promise.all([
    tg.call({ _: 'account.getPassword' }),
    tg.getChatMembers(channel, { type: 'admins' }),
  ])
  return { twoStep: Boolean(password.hasPassword), spareAdmin: admins.filter((admin) => !admin.user.isBot).length > 1 }
}

// Đồng hồ báo động: mỗi lần có tiến triển thì gọi alive() để đếm lại từ đầu.
function watchdog() {
  const controller = new AbortController()
  const { promise: failed, reject } = Promise.withResolvers<never>()
  failed.catch(() => {})
  let timer: NodeJS.Timeout | undefined
  const alive = () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      const error = new Error('Telegram không phản hồi')
      reject(error)
      controller.abort(error)
    }, MAX_SILENCE)
  }
  alive()
  return {
    alive,
    signal: controller.signal,
    race: <T,>(job: Promise<T>) => Promise.race([job, failed]),
    stop() {
      clearTimeout(timer)
      controller.abort()
    },
  }
}

// Mã hoá rồi gửi. Tên trên Telegram là dãy ngẫu nhiên, để tên file không lộ ra ở đó.
export const send = (data: Uint8Array<ArrayBuffer>, purpose: Purpose = 'part', name = randomUUID() + '.bin') =>
  retry('Gửi lên Telegram', async () => {
    const hash = createHash('sha256')
    const sealed = ReadableStream.from((async function* () {
      for await (const piece of seal((async function* () { yield data })(), data.length, purpose)) {
        hash.update(piece)
        yield piece
      }
    })())
    const dog = watchdog()
    try {
      const file = await dog.race(
        tg.uploadFile({
          file: sealed,
          fileSize: sealedSize(data.length),
          fileName: name,
          fileMime: 'application/octet-stream',
          abortSignal: dog.signal,
          progressCallback: dog.alive,
        }),
      )
      dog.alive()
      const message = await dog.race(tg.sendMedia(channel, InputMedia.document(file), { silent: true }))
      return { messageId: message.id, hash: hash.digest('hex') }
    } finally {
      dog.stop()
    }
  })

// Đọc trọn một tin nhắn nhỏ, như bản sao lưu.
export const readWhole = (messageId: number) => retry('Đọc từ Telegram', async () => {
  const [message] = await tg.getMessages(channel, messageId)
  if (message?.media?.type !== 'document') throw new Error('không tìm thấy dữ liệu trên Telegram')
  return tg.downloadAsBuffer(message.media)
})

// Đọc một khúc bất kỳ của một đoạn, mỗi lần tối đa 1 MB.
export function rangeReader(messageId: number) {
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
      return await tg.downloadChunk({ location, dcId: location.dcId, offset, limit })
    } catch (error) {
      file = undefined // địa chỉ file có hạn dùng, nên lỗi thì lần sau hỏi lại
      throw error
    }
  }
}

export async function stillThere(messageId: number): Promise<boolean> {
  const [message] = await tg.getMessages(channel, messageId)
  return message?.media?.type === 'document'
}

export async function removeMessages(ids: number[]): Promise<void> {
  for (let i = 0; i < ids.length; i += 100) await tg.deleteMessagesById(channel, ids.slice(i, i + 100))
}
