// Sao lưu sổ vào chính kênh Telegram chứa file, đã mã hoá.
// Mất Supabase thì chỉ cần tài khoản Telegram và mã khôi phục là dựng lại được sổ.
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import { useSyncExternalStore } from 'react'
import * as catalog from './catalog'
import { unsealSmall } from './crypto'
import { retry, sendSealed } from './files'
import { sentence, type Item } from './item'
import { backupsIn, readPart, removeMessages, useChannel } from './telegram'
import type { Vault } from './vault'

const KEEP = 10
const DAY = 24 * 60 * 60 * 1000

// Tên mang dấu của chìa chính, để biết mã khôi phục có khớp bản sao này không trước khi mở.
export const backupName = (check: string) =>
  `edrive-backup-${check.replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')}.bin`

// Hai sổ giống nhau thì ra cùng một dấu, nên biết được sổ có thay đổi hay không.
function fingerprint(items: Item[], vault: Vault | null): string {
  const rows = items
    .map((i) => [i.id, i.parentId, i.name, i.size, i.thumb, i.deletedAt])
    .sort((a, b) => Number(a[0]) - Number(b[0]))
  return bytesToHex(sha256(utf8ToBytes(JSON.stringify([vault?.box, rows]))))
}

// --- Đóng gói: JSON, nén gzip, rồi mã hoá ---

const convert = (data: Blob, by: CompressionStream | DecompressionStream) =>
  new Response(data.stream().pipeThrough(by)).blob()

async function fetchBackup(messageId: number): Promise<Uint8Array> {
  return retry('Đọc bản sao lưu', undefined, async () => {
    const chunks: Uint8Array<ArrayBuffer>[] = []
    for await (const chunk of readPart(messageId)) chunks.push(new Uint8Array(chunk))
    return new Uint8Array(await new Blob(chunks).arrayBuffer())
  })
}

async function unpack(sealed: Uint8Array): Promise<string> {
  const packed = await unsealSmall(sealed, 'backup')
  return (await convert(packed, new DecompressionStream('gzip'))).text()
}

async function backUp(): Promise<catalog.Backup> {
  const snapshot = await catalog.exportCatalog()
  const text = JSON.stringify({ kind: 'edrive-catalog', version: 1, ...snapshot })
  const packed = await convert(new Blob([text]), new CompressionStream('gzip'))
  const id = await retry('Gửi bản sao lưu', undefined, () =>
    sendSealed(packed, 'backup', backupName(snapshot.vault!.check)))

  // Đọc lại ngay: bản sao không mở được thì không tính là đã sao lưu.
  const same = await unpack(await fetchBackup(id)).then((copy) => copy === text, () => false)
  if (!same) {
    await removeMessages([id]).catch(() => {})
    throw new Error('Bản sao lưu vừa gửi bị lỗi')
  }

  const hash = fingerprint(snapshot.nodes.map(catalog.toItem), snapshot.vault)
  const backups = await catalog.addBackup({ id, at: new Date().toISOString(), hash })
  const old = backups.slice(0, -KEEP).map((b) => b.id)
  if (old.length > 0) {
    // Dọn chưa được thì lần sau dọn tiếp, vì sổ vẫn còn ghi.
    await removeMessages(old).then(() => catalog.dropBackups(old)).catch(() => {})
  }
  return backups.at(-1)!
}

// --- Khi nào sao lưu, và trạng thái để hiện lên màn hình ---

interface Status {
  at: string | null
  running: boolean
  error: string
}

let status: Status = { at: null, running: false, error: '' }
let again = false
const listeners = new Set<() => void>()

function set(part: Partial<Status>): void {
  status = { ...status, ...part }
  for (const listener of listeners) listener()
}

export const backupStatus = () => status

export const useBackupStatus = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => status,
  )

export async function requestBackup(): Promise<void> {
  if (status.running) {
    again = true // sổ vừa đổi trong lúc đang sao lưu, nên làm thêm một lượt
    return
  }
  set({ running: true, error: '' })
  do {
    again = false
    try {
      set({ at: (await backUp()).at, error: '' })
    } catch (error) {
      set({ error: sentence((error as Error).message) })
    }
  } while (again)
  set({ running: false })
}

// Mỗi ngày một lần, và chỉ khi sổ đã thay đổi so với bản gần nhất.
export async function backUpIfOld(items: Item[]): Promise<void> {
  const settings = await catalog.loadSettings()
  const last = settings?.backups.at(-1)
  set({ at: last?.at ?? null })
  if (items.length === 0) return
  if (last && Math.abs(Date.now() - Date.parse(last.at)) < DAY) return
  if (last?.hash === fingerprint(items, settings!.vault)) return
  await requestBackup()
}

addEventListener('beforeunload', (event) => { if (status.running) event.preventDefault() })

// --- Khôi phục vào một Supabase còn trống. Chìa chính phải được đặt trước ---

export async function restore(channelId: number, check: string): Promise<void> {
  useChannel(channelId)
  for await (const { id, name, date } of backupsIn(channelId)) {
    if (name !== backupName(check)) continue
    const sealed = await fetchBackup(id) // lỗi mạng thì dừng hẳn, không lặng lẽ lùi về bản cũ hơn
    const copy = await unpack(sealed).then(JSON.parse, () => null)
    if (copy?.kind !== 'edrive-catalog' || copy.version !== 1) continue // bản này hỏng, thử bản cũ hơn

    const hash = fingerprint(copy.nodes.map(catalog.toItem), copy.vault)
    const backups = [...copy.backups, { id, at: date.toISOString(), hash }]
    try {
      await catalog.restoreCatalog({ ...copy, channel_id: channelId, backups })
    } catch (error) {
      // Mạng chập chờn: có thể đã dựng xong dù báo lỗi.
      const settings = await catalog.loadSettings()
      if (settings?.vault?.check !== check) throw error
    }
    return
  }
  throw new Error('Không có bản sao lưu nào đọc được')
}
