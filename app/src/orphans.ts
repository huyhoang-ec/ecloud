// Tìm các đoạn rác trên Telegram: ecloud đã gửi nhưng không file nào trong sổ dùng tới.
// Xoá trên Telegram là mất hẳn, nên chỉ chạy khi người dùng bấm và xác nhận.
import { exportCatalog } from './catalog'
import { partsBefore, removeMessages } from './telegram'
import { KEEP_DAYS } from './unfinished'

const DAY = 24 * 60 * 60 * 1000
const AGE = (KEEP_DAYS + 1) * DAY // lâu hơn hạn gửi tiếp, để không xoá nhầm file còn đang gửi dở

async function usedMessages(): Promise<Set<number>> {
  const { nodes, parts, backups } = await exportCatalog()
  return new Set([
    ...parts.map((p) => p.message_id),
    ...nodes.flatMap((n) => (n.thumb_message_id === null ? [] : [n.thumb_message_id])),
    ...backups.map((b) => b.id),
  ])
}

export async function findOrphans(): Promise<{ ids: number[]; size: number }> {
  const old = await partsBefore(Date.now() - AGE)
  const used = await usedMessages()
  const orphans = old.filter((p) => !used.has(p.id))
  return { ids: orphans.map((p) => p.id), size: orphans.reduce((sum, p) => sum + p.size, 0) }
}

export async function removeOrphans(ids: number[]): Promise<void> {
  const used = await usedMessages() // hỏi lại sổ ngay trước khi xoá
  await removeMessages(ids.filter((id) => !used.has(id)))
}
