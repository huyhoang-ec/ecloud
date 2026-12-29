// Sao lưu sổ vào chính kênh Telegram chứa file, đã mã hoá.
// Hỏng máy thì chỉ cần tài khoản Telegram và mã khôi phục là dựng lại được sổ.
import { randomUUID } from 'node:crypto'
import { gunzipSync, gzipSync } from 'node:zlib'
import type { Catalog, Snapshot } from './catalog.ts'
import { unsealSmall } from './crypto.ts'
import type * as telegramModule from './telegram.ts'

const QUIET = 15_000 // sổ yên được chừng này thì sao lưu
const LONGEST = 10 * 60_000 // chép cả nghìn file liên tục thì cũng không chờ lâu hơn thế này
const RECENT = 10 // giữ các bản gần nhất, và thêm mỗi ngày một bản trong một tháng
const DAYS = 30

interface Copy extends Snapshot {
  kind: 'ecloud-catalog'
  version: 1
  device: string // máy đã tạo bản này
  backups: Kept[]
}
interface Kept {
  id: number
  at: number
}
export type BackupTelegram = Pick<typeof telegramModule, 'send' | 'readWhole' | 'removeMessages' | 'backupsIn' | 'backupName'>

export function openBackup(catalog: Catalog, telegram: BackupTelegram, say: (text: string) => void) {
  const device = catalog.get('device') ?? randomUUID()
  catalog.set('device', device)
  const kept = (): Kept[] => JSON.parse(catalog.get('backups') ?? '[]')

  const unpack = async (id: number): Promise<Copy | null> => {
    const sealed = await telegram.readWhole(id) // lỗi mạng thì báo lỗi, chỉ bản hỏng mới là null
    try {
      const copy = JSON.parse(gunzipSync(await (await unsealSmall(sealed, 'backup')).arrayBuffer()).toString())
      return copy.kind === 'ecloud-catalog' && copy.version === 1 ? copy : null
    } catch {
      return null
    }
  }
  const adopt = (copy: Copy, id: number, at: number) => {
    catalog.load(copy)
    catalog.set('backups', JSON.stringify([...copy.backups, { id, at }]))
  }

  const backUp = async (): Promise<void> => {
    const revision = catalog.revision()
    const copy: Copy = { kind: 'ecloud-catalog', version: 1, device, backups: kept(), ...catalog.snapshot() }
    const text = JSON.stringify(copy)
    const { messageId: id } = await telegram.send(new Uint8Array(gzipSync(text)), 'backup', telegram.backupName(catalog.get('check')!))

    // Đọc lại ngay: bản sao không mở được thì không tính là đã sao lưu.
    if (JSON.stringify(await unpack(id)) !== text) {
      await telegram.removeMessages([id]).catch(() => {})
      throw new Error('bản sao lưu vừa gửi bị lỗi')
    }
    const all = [...kept(), { id, at: Date.now() }]
    catalog.set('backups', JSON.stringify(all))
    catalog.set('saved', revision)

    const lastOfDay = new Map(all.map((b) => [new Date(b.at).toDateString(), b.id]))
    const keep = all.filter((b, i) =>
      i >= all.length - RECENT || (lastOfDay.get(new Date(b.at).toDateString()) === b.id && Date.now() - b.at < DAYS * 86_400_000))
    const old = all.filter((b) => !keep.includes(b)).map((b) => b.id)
    // Dọn chưa được thì lần sau dọn tiếp, vì sổ vẫn còn ghi.
    if (old.length > 0) await telegram.removeMessages(old).then(() => catalog.set('backups', JSON.stringify(keep)), () => {})
  }

  let timer: NodeJS.Timeout | undefined
  let since: number | undefined // có thay đổi chưa sao lưu từ lúc nào
  let running = Promise.resolve()
  const isSaved = () => Number(catalog.get('saved') ?? 0) === catalog.revision()
  const schedule = (): void => {
    since ??= Date.now()
    clearTimeout(timer)
    timer = setTimeout(() => {
      since = undefined
      running = running.then(backUp).catch((error) => {
        say('Chưa sao lưu được sổ, sẽ thử lại: ' + error.message)
        setTimeout(schedule, LONGEST / 5)
      })
    }, Math.max(0, Math.min(QUIET, since + LONGEST - Date.now())))
  }

  return {
    backUp,
    schedule,
    isSaved,

    // Kho vừa được dùng trên máy khác? Hai máy cùng ghi thì sổ của máy này sẽ che mất file của máy kia.
    async otherDevice(): Promise<'none' | 'adopted' | 'conflict'> {
      const last = kept().at(-1)?.id ?? 0
      for await (const { id, name, date } of telegram.backupsIn(Number(catalog.get('channel')))) {
        if (id <= last || name !== telegram.backupName(catalog.get('check')!)) break
        const copy = await unpack(id)
        if (!copy || copy.device === device) continue
        if (!isSaved()) return 'conflict'
        adopt(copy, id, date.getTime())
        return 'adopted'
      }
      return 'none'
    },

    // Dựng lại sổ từ bản sao lưu mới nhất còn đọc được. Chìa chính phải được đặt trước.
    async restore(channelId: number, check: string): Promise<void> {
      for await (const { id, name, date } of telegram.backupsIn(channelId)) {
        const copy = name === telegram.backupName(check) ? await unpack(id) : null
        if (!copy) continue // bản của chìa khác hoặc bị hỏng, thử bản cũ hơn
        adopt(copy, id, date.getTime())
        return
      }
      throw new Error('Không có bản sao lưu nào đọc được')
    },
  }
}
