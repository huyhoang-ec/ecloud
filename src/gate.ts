// Cửa vào kho: đăng nhập Telegram, lập kho lần đầu, hoặc dựng lại kho cũ bằng mã khôi phục.
import type { Ask } from './ask.ts'
import type { openBackup } from './backup.ts'
import type { Catalog } from './catalog.ts'
import { useMaster } from './crypto.ts'
import type * as telegramModule from './telegram.ts'
import * as vault from './vault.ts'

export interface Doors {
  ask: Ask
  say(text: string): void
  catalog: Catalog
  telegram: Pick<typeof telegramModule, 'start' | 'isWrongApi' | 'explain' | 'findStore' | 'openChannel' | 'createChannel' | 'backupName'>
  secrets: { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<void> }
  backup: Pick<ReturnType<typeof openBackup>, 'restore' | 'backUp' | 'otherDevice'>
}

const QUESTIONS = {
  phone: 'Số điện thoại Telegram',
  code: 'Mã đăng nhập vừa gửi vào ứng dụng Telegram',
  password: 'Mật khẩu hai lớp của Telegram',
}

export async function confirmCode(secret: vault.Secret, ask: Ask, say: (text: string) => void): Promise<void> {
  const code = vault.toCode(secret)
  say('')
  say(`MÃ KHÔI PHỤC:  ${code}`)
  say('Đổi máy hoặc hỏng máy thì chỉ mã này mở lại được kho. Mất mã là mất hết, không ai lấy lại được.')
  say('Ai có cả mã này lẫn tài khoản Telegram của bạn thì mở được file, nên hãy chép vào chỗ kín.')
  say('')
  while ((await ask('Cất mã xong, gõ lại 4 ký tự cuối để xác nhận')).toUpperCase() !== code.slice(-4)) say('Chưa đúng, hãy xem lại mã vừa cất')
}

export async function enter({ ask, say, catalog, telegram, secrets, backup }: Doors): Promise<void> {
  // 1. Đăng nhập Telegram
  const saved = await secrets.getItem('api')
  let api: { id: number; hash: string } | null = saved && JSON.parse(saved)
  for (;;) {
    if (!api) {
      say('Lấy API_ID và API_HASH ở https://my.telegram.org, mục API development tools. Chỉ cần nhập một lần.')
      const id = await ask('API_ID')
      const hash = (await ask('API_HASH', true)).trim()
      if (!/^\d{1,9}$/.test(id) || !/^[0-9a-f]{32}$/i.test(hash)) {
        say('API_ID là một dãy số, API_HASH gồm 32 ký tự')
        continue
      }
      api = { id: Number(id), hash }
    }
    try {
      await telegram.start(api.id, api.hash, (question, error) => {
        if (error) say(error)
        return ask(QUESTIONS[question], question === 'password')
      })
      break
    } catch (error) {
      if (!telegram.isWrongApi(error)) throw new Error(telegram.explain(error))
      say(telegram.explain(error))
      api = null
    }
  }
  if (JSON.stringify(api) !== saved) await secrets.setItem('api', JSON.stringify(api))

  // 2. Máy này đã có sổ và chìa
  const known = await secrets.getItem('master')
  const master = known === null ? null : Uint8Array.from(Buffer.from(known, 'base64'))
  const channel = catalog.get('channel')
  if (channel !== null && master && (await vault.checkOf(await vault.open(master))) === catalog.get('check')) {
    useMaster(await vault.open(master))
    await telegram.openChannel(Number(channel))
    const other = await backup.otherDevice()
    if (other === 'adopted') throw new Error('Kho vừa được dùng trên máy khác. Đã lấy sổ mới nhất về, hãy mở lại ecloud.')
    if (other === 'conflict') {
      throw new Error('Kho vừa được dùng trên máy khác, trong khi máy này còn thay đổi chưa sao lưu. Ổ đã dừng để không mất file nào, hãy xem README.md.')
    }
    return
  }

  // 3. Telegram đã có kho thì dựng lại
  say('Đang tìm kho cũ trên Telegram...')
  const store = await telegram.findStore()
  if (store) {
    say(`Tìm thấy kho sao lưu lúc ${store.date.toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })}. Nếu lập kho mới, kho này vẫn nằm yên trong Telegram.`)
    for (let secret = master; ; secret = null) {
      if (!secret) {
        const code = await ask('Nhập mã khôi phục để dựng lại, hoặc bấm Enter để lập kho mới')
        if (!code) break
        secret = vault.readCode(code)
      }
      const key = secret && (await vault.open(secret))
      const check = key && (await vault.checkOf(key))
      if (!check || telegram.backupName(check) !== store.name) {
        if (!master || secret !== master) say('Mã khôi phục chưa đúng')
        continue
      }
      useMaster(key)
      await telegram.openChannel(store.channelId)
      await backup.restore(store.channelId, check)
      catalog.set('check', check)
      await secrets.setItem('master', Buffer.from(secret!).toString('base64'))
      say('Đã dựng lại kho từ bản sao lưu.')
      return
    }
  }

  // 4. Lập kho mới. Chỉ lưu chìa sau khi người dùng xác nhận đã cất mã.
  const secret = vault.newSecret()
  await confirmCode(secret, ask, say)
  const key = await vault.open(secret)
  useMaster(key)
  await secrets.setItem('master', Buffer.from(secret).toString('base64'))
  const id = await telegram.createChannel()
  catalog.load({ nodes: [], parts: [], channelId: id })
  catalog.set('backups', '[]')
  catalog.set('check', await vault.checkOf(key))
  await backup.backUp()
}
