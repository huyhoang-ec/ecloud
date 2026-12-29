// ecloud thành một ổ đĩa của Windows.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { advice } from './advice.ts'
import { ask } from './ask.ts'
import { openBackup } from './backup.ts'
import { openCatalog } from './catalog.ts'
import * as config from './config.ts'
import { enter } from './gate.ts'
import { prepare } from './install.ts'
import { letterFor } from './letter.ts'
import { mount } from './mount.ts'
import { secrets } from './secrets.ts'
import { serve } from './server.ts'
import { openStore } from './store.ts'
import * as telegram from './telegram.ts'

const say = (text: string) => console.log(text)
const browse = (what: string) => spawn('explorer.exe', [what], { detached: true, stdio: 'ignore' }).unref()

function stop(error: Error): never {
  console.error('Không chạy được:', error.message)
  process.exit(1)
}

async function main(): Promise<void> {
  const catalog = openCatalog(config.catalogFile)
  const letter = letterFor(catalog, config.wantedLetter)
  if (existsSync(letter + '\\')) throw new Error(`Ổ ${letter} đang được dùng, có thể ecloud đã mở sẵn. Nếu không phải, hãy chọn chữ khác theo .env.example`)
  const rclone = await prepare(ask)
  const backup = openBackup(catalog, telegram, say)

  // Đã có sổ trên máy thì hiện ổ ngay, còn Telegram nối ở phía sau. Lần đầu thì phải hỏi xong đã.
  const entering = enter({ ask, say, browse, catalog, telegram, secrets, backup })
  if (catalog.get('channel') === null || !existsSync(telegram.SESSION)) await entering
  entering.then(() => { if (!backup.isSaved()) backup.schedule() }, stop)

  const store = openStore(catalog, {
    range(messageId) {
      const read = telegram.rangeReader(messageId)
      return (offset, limit) => entering.then(() => read(offset, limit))
    },
    send: (data) => entering.then(() => telegram.send(data)),
    stillThere: (messageId) => entering.then(() => telegram.stillThere(messageId)),
  }, () => void entering.then(backup.schedule))

  const server = await serve(store, (error) => say('Lỗi, sẽ thử lại: ' + error), (name) => say('Đã lưu lên kho: ' + name))
  const drive = await mount({ ...config, ...server, letter, rclone, name: 'ecloud' })
  say(`Ổ ${letter} đã sẵn sàng. Đóng cửa sổ này là tắt ổ.`)
  say('File vừa chép vào chỉ an toàn khi có dòng "Đã lưu lên kho". Lỡ đóng sớm thì lần mở sau sẽ gửi tiếp.')
  browse(letter + '\\')
  void entering.then(telegram.safety).then((found) => advice(found).forEach(say)).catch(() => {}) // chỉ là lời nhắc, không hỏi được thì thôi
  for (const signal of ['SIGINT', 'SIGHUP', 'SIGTERM'] as const) process.once(signal, () => void drive.stop())
  say(await drive.ended)
}

main().then(() => process.exit(), stop)
