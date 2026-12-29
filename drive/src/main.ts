// ecloud thành một ổ đĩa của Windows.
import './globals'
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { Writable } from 'node:stream'
import { ReadableStream as NodeStream } from 'node:stream/web'
import { backupStatus, backUpIfOld, requestBackup } from '../../app/src/backup'
import * as catalog from '../../app/src/catalog'
import { seal, sealedSize, useMaster } from '../../app/src/crypto'
import { retry } from '../../app/src/files'
import { openChannel, rangeReader, sendPart, start, stillThere } from '../../app/src/telegram'
import { checkOf, open, unlockSecret, type Vault } from '../../app/src/vault'
import { mount } from './mount'
import { HOME, secrets } from './secrets'
import { serve } from './server'
import { openStore } from './store'

// Muốn đổi thì ghi vào file .env ở thư mục gốc, xem .env.example.
const {
  ECLOUD_LETTER: LETTER = 'E:',
  ECLOUD_CACHE_DIR: CACHE_DIR = join(HOME, 'cache'),
  ECLOUD_CACHE_SIZE: CACHE_SIZE = '5G',
  ECLOUD_CACHE_AGE: CACHE_AGE = '1h',
} = process.env

function ask(question: string, hidden = false): Promise<string> {
  if (!process.stdin.isTTY) throw new Error('Cần đăng nhập: hãy mở bằng ecloud-drive.cmd')
  let muted = false
  const output = new Writable({
    write(chunk, _, done) {
      if (!muted) process.stdout.write(chunk)
      done()
    },
  })
  return new Promise((resolve) => {
    const line = createInterface({ input: process.stdin, output, terminal: true })
    line.once('SIGINT', () => process.exit())
    line.question(question + (hidden ? ' (gõ sẽ không hiện chữ): ' : ': '), (answer) => {
      line.close()
      if (hidden) process.stdout.write('\n')
      resolve(hidden ? answer : answer.trim())
    })
    muted = hidden
  })
}

async function logIn(): Promise<void> {
  while (!(await catalog.hasSession())) {
    const email = await ask('Email đăng nhập ecloud')
    await catalog.signIn(email, await ask('Mật khẩu ecloud', true)).catch((error) => console.log(error.message))
  }
}

async function unlockVault(vault: Vault): Promise<void> {
  const saved = await secrets.getItem('master')
  let secret = saved && Uint8Array.from(Buffer.from(saved, 'base64'))
  if (!secret || (await checkOf(await open(secret))) !== vault.check) {
    do {
      secret = await unlockSecret(vault, await ask('Mật khẩu mã hoá', true))
      if (!secret) console.log('Mật khẩu mã hoá chưa đúng')
    } while (!secret)
    await secrets.setItem('master', Buffer.from(secret).toString('base64'))
  }
  useMaster(await open(secret))
}

const sendOne = (data: Uint8Array<ArrayBuffer>) => retry('Gửi một đoạn', undefined, async () => {
  const hash = createHash('sha256')
  const sealed = NodeStream.from((async function* () {
    for await (const piece of seal((async function* () { yield data })(), data.length)) {
      hash.update(piece)
      yield piece
    }
  })())
  const messageId = await sendPart(sealed as unknown as ReadableStream<Uint8Array>, sealedSize(data.length), randomUUID() + '.bin')
  return { messageId, hash: hash.digest('hex') }
})

// Sổ đổi thì sao lưu lên Telegram, sau khi đã yên được một phút.
let timer: NodeJS.Timeout | undefined
function backUpSoon(): void {
  clearTimeout(timer)
  timer = setTimeout(async () => {
    await requestBackup()
    if (backupStatus().error) console.log('Chưa sao lưu được sổ:', backupStatus().error)
  }, 60_000)
}

const QUESTIONS = { phone: 'Số điện thoại Telegram', code: 'Mã Telegram vừa gửi', password: 'Mật khẩu hai lớp của Telegram' }

async function main(): Promise<void> {
  if (!/^[D-Z]:$/i.test(LETTER)) throw new Error('ECLOUD_LETTER phải là một chữ cái ổ đĩa, ví dụ E:')
  if (!catalog.configured) throw new Error('Thiếu VITE_SUPABASE_URL và VITE_SUPABASE_KEY trong file .env')
  await logIn()
  const settings = await catalog.loadSettings()
  if (!settings?.vault || settings.channelId === null) throw new Error('Kho chưa sẵn sàng: hãy mở trang web ecloud một lần trước')
  await unlockVault(settings.vault)
  console.log('Đang nối tới Telegram...')
  await start(settings.apiId, settings.apiHash, (question, error) => {
    if (error) console.log(error)
    return ask(QUESTIONS[question], question === 'password')
  })
  await openChannel(settings.channelId, async () => {})

  const never = new AbortController().signal
  const store = openStore({
    ...catalog,
    items: catalog.loadItems,
    parts: async (item) => (await catalog.loadParts([item])).get(item.id)!,
    range: (messageId) => rangeReader(messageId, never),
    send: sendOne,
    usable: async (id) => (await stillThere([id])).has(id) && (await catalog.findByMessage(id)) === null,
  }, join(HOME, 'unfinished.json'), { onChange: backUpSoon })
  await store.find([]) // đọc sổ một lần, lỗi thì báo ngay
  const server = await serve(
    store,
    (message) => console.log('Lỗi, sẽ thử lại:', message),
    (name) => console.log('Đã lưu lên kho:', name),
  )
  const drive = await mount({
    ...server, letter: LETTER, name: 'ecloud', cacheDir: CACHE_DIR, cacheSize: CACHE_SIZE, cacheAge: CACHE_AGE,
    logFile: join(HOME, 'rclone.log'),
  })
  console.log(`Xong. Ổ ${LETTER} đã sẵn sàng. Đóng cửa sổ này là tắt ổ.`)
  console.log('File vừa chép vào chỉ an toàn khi có dòng "Đã lưu lên kho". Lỡ đóng sớm thì lần mở sau sẽ gửi tiếp.')
  spawn('explorer.exe', [LETTER + '\\'], { detached: true, stdio: 'ignore' }).unref()
  catalog.loadItems().then(backUpIfOld).catch(() => {})
  for (const signal of ['SIGINT', 'SIGHUP', 'SIGTERM'] as const) process.once(signal, () => void drive.stop())
  console.log(await drive.ended)
}

main().then(
  () => process.exit(),
  (error: Error) => {
    console.error('Không chạy được:', error.message)
    process.exit(1)
  },
)
