// Talks to Telegram. The session stays on this PC.
import { createHash, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { ReadableStream } from 'node:stream/web'
import { InputMedia, TelegramClient } from '@mtcute/node'
import type { Safety } from './advice.ts'
import { seal, sealedSize, type Purpose } from './crypto.ts'
import { HOME } from './secrets.ts'

const CHANNEL = 'ecloud storage'
export const SESSION = join(HOME, 'edrive.session') // the project's old name; changing it means signing in again
const BACKUP = 'ecloud-backup-' // every catalogue backup has a name starting like this
const DEPTH = 5000 // backups are frequent, so the newest one is always near the top of the channel
const MAX_SILENCE = 10 * 60 * 1000 // 10 minutes without a word from Telegram counts as a failure
const RETRIES = 3

let tg: TelegramClient
let channel: number

export type Question = 'phone' | 'code' | 'password'

const KNOWN: Record<string, string> = {
  PHONE_NUMBER_INVALID: 'That phone number is not valid',
  PHONE_CODE_EXPIRED: 'The code has expired, please start again',
  API_ID_INVALID: 'API_ID or API_HASH is not correct',
}

export function explain(error: unknown): string {
  const { text, seconds, message } = error as { text?: string; seconds?: number; message: string }
  if (seconds) return `Telegram asks to wait ${Math.ceil(seconds / 60)} min before trying again`
  return KNOWN[text ?? ''] ?? message
}
export const isWrongApi = (error: unknown) => (error as { text?: string }).text === 'API_ID_INVALID'

// Local Vietnamese numbers work too: '0912 345 678' becomes '+84912345678'.
export function phoneNumber(text: string): string {
  const digits = text.replace(/[^\d+]/g, '')
  if (digits.startsWith('+')) return digits.replace(/^\+840/, '+84')
  return digits.startsWith('0') ? '+84' + digits.slice(1) : '+' + digits
}

// Retry up to 3 times. When Telegram asks to wait, wait exactly that long.
export async function retry<T>(label: string, job: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await job()
    } catch (error) {
      if (attempt === RETRIES) throw new Error(`${label} failed after ${RETRIES} retries: ${explain(error)}`)
      const seconds = (error as { seconds?: unknown }).seconds
      await new Promise((done) => setTimeout(done, (typeof seconds === 'number' ? seconds : 2) * 1000))
    }
  }
}

// Sign in if this PC is not signed in yet. ask: put one question to the user, along with the previous error.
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
        invalidCodeCallback: (type) => { error = type === 'code' ? 'Wrong code' : 'Wrong password' },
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

// Create the private channel that holds the files.
export async function createChannel(): Promise<number> {
  const chat = await tg.createChannel({
    title: CHANNEL,
    description: 'Holds the file parts of ecloud. Do not delete messages here.',
  })
  return (channel = chat.id)
}

export async function openChannel(id: number): Promise<void> {
  // A new PC, or one that just switched to a spare account, does not know the channel yet: look through the chat list.
  const known = await tg.getChat(id).then(() => true, () => false)
  if (!known) {
    await tg.findDialogs(id).catch(() => {
      throw new Error('This Telegram account has no access to the channel that holds the store')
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

// The catalogue backups in a channel, newest first.
export async function* backupsIn(channelId: number): AsyncGenerator<BackupMessage> {
  for await (const message of tg.iterHistory(channelId, { limit: DEPTH })) {
    const name = message.media?.type === 'document' ? message.media.fileName : null
    if (name?.startsWith(BACKUP)) yield { id: message.id, name, date: message.date }
  }
}

export type FoundStore = BackupMessage & { channelId: number }

// The stores this account can reach, newest first. A store is recognised by the backups inside, so the channel can be renamed.
// Channels where the account is only an admin count too, so a spare account can open the store.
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

// Watchdog: every bit of progress calls alive() to restart the countdown.
function watchdog() {
  const controller = new AbortController()
  const { promise: failed, reject } = Promise.withResolvers<never>()
  failed.catch(() => {})
  let timer: NodeJS.Timeout | undefined
  const alive = () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      const error = new Error('Telegram is not responding')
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

// Encrypt, then send. The name on Telegram is random, so the real file name does not leak.
export const send = (data: Uint8Array<ArrayBuffer>, purpose: Purpose = 'part', name = randomUUID() + '.bin') =>
  retry('Sending to Telegram', async () => {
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

// Read one small message in full, such as a backup.
export const readWhole = (messageId: number) => retry('Reading from Telegram', async () => {
  const [message] = await tg.getMessages(channel, messageId)
  if (message?.media?.type !== 'document') throw new Error('data not found on Telegram')
  return tg.downloadAsBuffer(message.media)
})

// Read any chunk of a part, at most 1 MB at a time.
export function rangeReader(messageId: number) {
  const find = async () => {
    const [message] = await tg.getMessages(channel, messageId)
    if (message?.media?.type !== 'document') throw new Error('data not found on Telegram')
    return message.media
  }
  let file: ReturnType<typeof find> | undefined
  return async (offset: number, limit: number): Promise<Uint8Array> => {
    file ??= find()
    try {
      const location = await file
      return await tg.downloadChunk({ location, dcId: location.dcId, offset, limit })
    } catch (error) {
      file = undefined // file addresses expire, so after an error ask for a new one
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
