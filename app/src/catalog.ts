// Sổ của kho, nằm trên Supabase. Mọi quy tắc và khoá nằm trong supabase/schema.sql.
import { createClient } from '@supabase/supabase-js'
import { sentence, type Item } from './item'
import type { Vault } from './vault'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_KEY as string | undefined
export const configured = Boolean(url && key)

const supabase = createClient(url || 'http://localhost', key || 'missing')

export class CatalogError extends Error {
  // refused: Supabase đã trả lời là từ chối, nên chắc chắn chưa ghi gì.
  constructor(message: string, readonly refused: boolean, readonly code = '') {
    super(message)
  }
}

const KNOWN: Record<string, string> = {
  '23505': 'Đã có mục trùng tên trong thư mục này',
  '23514': 'Tên không hợp lệ: không được chứa \\ / : * ? " < > | hoặc kết thúc bằng dấu chấm',
  '42501': 'Tài khoản này không phải chủ kho',
  PGRST202: 'Supabase chưa có sổ: hãy chạy file supabase/schema.sql',
  PGRST205: 'Supabase chưa có sổ: hãy chạy file supabase/schema.sql',
}

function unwrap<T>(result: { data: T; error: { message: string; code?: string } | null }): NonNullable<T> {
  const { data, error } = result
  if (error) {
    const message = KNOWN[error.code ?? ''] ?? (error.code ? sentence(error.message) : 'Không kết nối được Supabase')
    throw new CatalogError(message, Boolean(error.code), error.code)
  }
  return data as NonNullable<T>
}

// --- Đăng nhập ---

export async function hasSession(): Promise<boolean> {
  const { data } = await supabase.auth.getSession()
  return data.session !== null
}

export async function signIn(email: string, password: string): Promise<void> {
  const { error } = await supabase.auth.signInWithPassword({ email, password })
  if (!error) return
  if (error.code === 'invalid_credentials') throw new Error('Email hoặc mật khẩu chưa đúng')
  if (error.status === 429) throw new Error('Thử quá nhiều lần, hãy chờ một lúc')
  throw new Error(error.status ? sentence(error.message) : 'Không kết nối được Supabase')
}

export async function signOut(): Promise<void> {
  await supabase.auth.signOut({ scope: 'local' })
}

// --- Cài đặt ---

// Một bản sao lưu của sổ, nằm ở tin nhắn nào.
export interface Backup {
  id: number
  at: string
  hash: string
}

export interface Settings {
  apiId: number
  apiHash: string
  channelId: number | null
  vault: Vault | null // chìa chính đã bọc bằng mật khẩu mã hoá
  backups: Backup[] // cũ nhất đứng đầu
}

export async function loadSettings(): Promise<Settings | null> {
  const [row] = unwrap(await supabase.from('settings').select('*'))
  if (!row) return null
  if (row.backups === undefined) throw new Error('Supabase cần cập nhật: hãy chạy lại file supabase/schema.sql')
  return { apiId: row.api_id, apiHash: row.api_hash, channelId: row.channel_id, vault: row.vault, backups: row.backups }
}

export async function saveSettings(apiId: number, apiHash: string): Promise<void> {
  unwrap(await supabase.rpc('save_settings', { new_api_id: apiId, new_api_hash: apiHash }))
}

export async function saveChannel(channelId: number): Promise<void> {
  unwrap(await supabase.rpc('save_channel', { new_channel_id: channelId }))
}

// Chỉ ghi khi két trên Supabase vẫn là két cũ, để hai thiết bị không ghi đè chìa của nhau.
export async function saveVault(vault: Vault, old: Vault | null): Promise<void> {
  unwrap(await supabase.rpc('save_vault', { new_vault: vault, old_vault: old }))
}

// --- File và thư mục ---

export interface Part {
  no: number
  messageId: number
  size: number
  hash: string
}

export interface Row {
  id: number
  parent_id: number | null
  name: string
  kind: 'folder' | 'file'
  size: number
  thumb_message_id: number | null
  encrypted: boolean
  created_at: string
  deleted_at: string | null
}

export const toItem = (row: Row): Item => ({
  id: row.id,
  parentId: row.parent_id ?? 0,
  name: row.name,
  kind: row.kind,
  size: row.size,
  thumb: row.thumb_message_id,
  encrypted: row.encrypted,
  createdAt: Date.parse(row.created_at),
  deletedAt: row.deleted_at === null ? null : Date.parse(row.deleted_at),
})

const parent = (id: number) => (id === 0 ? null : id)
const clean = (name: string) => name.trim().normalize('NFC')

// Supabase chỉ trả tối đa 1000 dòng mỗi lần, nên đọc nhiều lượt đến khi hết.
export async function loadItems(): Promise<Item[]> {
  const items: Item[] = []
  for (;;) {
    const rows = unwrap(
      await supabase.from('nodes').select('*').gt('id', items.at(-1)?.id ?? 0).order('id').limit(1000),
    ) as Row[]
    if (rows.length === 0) return items
    items.push(...rows.map(toItem))
  }
}

const change = async (name: string, args: object) => toItem(unwrap(await supabase.rpc(name, args)) as Row)

export const createFolder = (parentId: number, name: string) =>
  change('create_folder', { parent: parent(parentId), name: clean(name) })

export const addFile = (parentId: number, name: string, size: number, thumb: number | null, parts: Part[]) =>
  change('add_file', { parent: parent(parentId), name: clean(name), size, thumb, parts, encrypted: true })

// Windows và nhiều phần mềm tạo file rỗng trước rồi mới ghi. File rỗng không có đoạn nào trên Telegram.
export const addEmptyFile = async (parentId: number, name: string): Promise<Item> =>
  toItem(unwrap(await supabase.from('nodes')
    .insert({ parent_id: parent(parentId), name: clean(name), kind: 'file', size: 0, encrypted: true })
    .select('*').single()) as Row)

export const moveItem = (id: number, parentId: number, name: string) =>
  change('move_node', { node: id, parent: parent(parentId), name: clean(name) })

export const trashItem = (id: number) => change('trash_node', { node: id })
export const restoreItem = (id: number) => change('restore_node', { node: id })
export const setThumb = (id: number, messageId: number) => change('set_thumb', { node: id, message: messageId })

// Các đoạn của một hoặc nhiều file, hỏi sổ một lượt. Mỗi lượt nên dưới 100 file.
export async function loadParts(files: Item[]): Promise<Map<number, Part[]>> {
  const found = new Map<number, Part[]>(files.map((f) => [f.id, []]))
  let missing = files.reduce((sum, f) => sum + f.size, 0) // đủ dung lượng rồi thì khỏi hỏi thêm lượt nữa
  for (let from = 0; missing > 0; ) {
    const rows = unwrap(
      await supabase.from('parts').select('*').in('node_id', [...found.keys()])
        .order('node_id').order('part_no').range(from, from + 999),
    )
    if (rows.length === 0) break
    from += rows.length
    for (const r of rows) {
      found.get(r.node_id)!.push({ no: r.part_no, messageId: r.message_id, size: r.size, hash: r.hash })
      missing -= r.size
    }
  }
  for (const f of files) {
    if (found.get(f.id)!.reduce((sum, p) => sum + p.size, 0) !== f.size) throw new Error(`Sổ thiếu thông tin các đoạn của "${f.name}"`)
  }
  return found
}

// File nào đang dùng tin nhắn này? Để biết chắc một lần ghi sổ đã thành công hay chưa.
export async function findByMessage(messageId: number): Promise<Item | null> {
  const [part] = unwrap(await supabase.from('parts').select('*').eq('message_id', messageId).limit(1))
  if (!part) return null
  const [row] = unwrap(await supabase.from('nodes').select('*').eq('id', part.node_id).limit(1)) as Row[]
  return row ? toItem(row) : null
}

export async function loadExpired(days: number): Promise<{ id: number; messageIds: number[] }[]> {
  const rows = unwrap(await supabase.rpc('expired_nodes', { days })) as { node_id: number; message_ids: number[] }[]
  return rows.map((r) => ({ id: r.node_id, messageIds: r.message_ids }))
}

// --- Sao lưu ---

export interface Snapshot {
  nodes: Row[]
  parts: { message_id: number }[]
  vault: Vault | null
  channel_id: number
  backups: Backup[]
}

export const exportCatalog = async () => unwrap(await supabase.rpc('export_catalog')) as Snapshot

export const addBackup = async (backup: Backup) => unwrap(await supabase.rpc('add_backup', { entry: backup })) as Backup[]

export async function dropBackups(ids: number[]): Promise<void> {
  unwrap(await supabase.rpc('drop_backups', { ids }))
}

export async function restoreCatalog(snapshot: Snapshot): Promise<void> {
  unwrap(await supabase.rpc('restore_catalog', { snapshot }))
}

export async function forgetItem(id: number): Promise<void> {
  unwrap(await supabase.rpc('forget_node', { node: id }))
}
