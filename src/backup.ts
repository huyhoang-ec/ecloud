// Backs up the catalogue, encrypted, to the same Telegram channel that holds the files.
// If this PC dies, a Telegram account and the recovery code are enough to rebuild it.
import { randomUUID } from 'node:crypto'
import { gunzipSync, gzipSync } from 'node:zlib'
import type { Catalog, Snapshot } from './catalog.ts'
import { unsealSmall } from './crypto.ts'
import type * as telegramModule from './telegram.ts'

const QUIET = 15_000 // back up once the catalogue has been quiet this long
const LONGEST = 10 * 60_000 // but never wait longer than this, even while thousands of files are being copied
const RECENT = 10 // keep the latest copies, plus one a day for a month
const DAYS = 30

interface Copy extends Snapshot {
  kind: 'ecloud-catalog'
  version: 1
  device: string // the PC that made this copy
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
    const sealed = await telegram.readWhole(id) // a network error is thrown; only a damaged copy gives null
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

    // Read it back at once: a copy that cannot be opened does not count as a backup.
    if (JSON.stringify(await unpack(id)) !== text) {
      await telegram.removeMessages([id]).catch(() => {})
      throw new Error('the backup just sent is damaged')
    }
    const all = [...kept(), { id, at: Date.now() }]
    catalog.set('backups', JSON.stringify(all))
    catalog.set('saved', revision)

    const lastOfDay = new Map(all.map((b) => [new Date(b.at).toDateString(), b.id]))
    const keep = all.filter((b, i) =>
      i >= all.length - RECENT || (lastOfDay.get(new Date(b.at).toDateString()) === b.id && Date.now() - b.at < DAYS * 86_400_000))
    const old = all.filter((b) => !keep.includes(b)).map((b) => b.id)
    // If this clean-up fails, the next one catches up, because the list is still in the catalogue.
    if (old.length > 0) await telegram.removeMessages(old).then(() => catalog.set('backups', JSON.stringify(keep)), () => {})
  }

  let timer: NodeJS.Timeout | undefined
  let since: number | undefined // when the oldest change not yet backed up was made
  let running = Promise.resolve()
  const isSaved = () => Number(catalog.get('saved') ?? 0) === catalog.revision()
  const schedule = (): void => {
    since ??= Date.now()
    clearTimeout(timer)
    timer = setTimeout(() => {
      since = undefined
      running = running.then(backUp).catch((error) => {
        say('Could not back up the catalogue, will retry: ' + error.message)
        setTimeout(schedule, LONGEST / 5)
      })
    }, Math.max(0, Math.min(QUIET, since + LONGEST - Date.now())))
  }

  return {
    backUp,
    schedule,
    isSaved,

    // Was the store just used on another PC? If both write, this PC's catalogue would hide the other's files.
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

    // Rebuild the catalogue from the newest readable backup. The master key must be set first.
    async restore(channelId: number, check: string): Promise<void> {
      for await (const { id, name, date } of telegram.backupsIn(channelId)) {
        const copy = name === telegram.backupName(check) ? await unpack(id) : null
        if (!copy) continue // made with another key or damaged: try an older one
        adopt(copy, id, date.getTime())
        return
      }
      throw new Error('No readable backup found')
    },
  }
}
