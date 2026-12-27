// Một file hoặc thư mục, và vài hàm nhỏ để hiển thị nó.
export interface Item {
  id: number
  parentId: number // 0 là thư mục ngoài cùng
  name: string
  kind: 'folder' | 'file'
  size: number
  thumb: number | null // số tin nhắn chứa ảnh thu nhỏ
  createdAt: number
  encrypted: boolean // file gửi trước khi có mã hoá thì là false
  deletedAt: number | null // có giá trị là đang trong thùng rác
}

// Kèm tên các thư mục chứa nó, từ ngoài vào trong.
export interface PlacedItem extends Item {
  path: string[]
}

export const TRASH_DAYS = 30
const DAY = 24 * 60 * 60 * 1000

export const daysLeft = (item: Item) =>
  Math.max(0, Math.ceil(((item.deletedAt ?? 0) + TRASH_DAYS * DAY - Date.now()) / DAY))

// Bản sao thứ mấy của một tên: 'anh.jpg', 'anh (1).jpg', 'anh (2).jpg'...
export function numbered(name: string, copy: number): string {
  if (copy === 0) return name
  const dot = name.lastIndexOf('.') > 0 ? name.lastIndexOf('.') : name.length
  return `${name.slice(0, dot)} (${copy})${name.slice(dot)}`
}

export const extension = (name: string) => (name.includes('.') ? name.split('.').at(-1)!.toLowerCase() : '')

// Chỉ những loại ảnh này được mở ngay trong trang. Loại khác (SVG, HTML...) có thể chứa mã độc.
const IMAGE_TYPES: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif',
  webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp',
}
export const imageType = (item: Item): string | undefined =>
  item.kind === 'file' ? IMAGE_TYPES[extension(item.name)] : undefined

const AUDIO_TYPES: Record<string, string> = {
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav',
  ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac',
}
export const audioType = (item: Item): string | undefined =>
  item.kind === 'file' ? AUDIO_TYPES[extension(item.name)] : undefined

export const isPdf = (item: Item) => item.kind === 'file' && extension(item.name) === 'pdf'

// Mở như chữ thường, không bao giờ chạy như trang web, nên html hay js cũng an toàn.
const TEXT = new Set(
  'txt md csv tsv json jsonl log xml yml yaml ini conf toml srt vtt sql html css js jsx ts tsx py java c cpp h cs go rs php rb sh ps1 bat'.split(' '),
)
export const isText = (item: Item) => item.kind === 'file' && TEXT.has(extension(item.name))

// Trình duyệt tự xem bên trong để biết kiểu nén, nên mov và m4v khai là mp4 cũng được.
const VIDEO_TYPES: Record<string, string> = {
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/mp4', webm: 'video/webm',
}
export const videoType = (item: { name: string; kind?: string }): string | undefined =>
  item.kind === 'folder' ? undefined : VIDEO_TYPES[extension(item.name)]

// --- Xếp loại, để lọc và để tính dung lượng ---

export const KIND_NAMES = {
  folder: 'Thư mục', image: 'Ảnh', video: 'Video', audio: 'Nhạc', pdf: 'PDF',
  word: 'Word', excel: 'Excel', slides: 'PowerPoint', text: 'Văn bản', archive: 'File nén', other: 'Loại khác',
}
export type Kind = keyof typeof KIND_NAMES

const KINDS: Partial<Record<Kind, string>> = {
  image: 'jpg jpeg png gif webp avif bmp heic heif tif tiff svg raw dng cr2 nef arw psd ai',
  video: 'mp4 m4v mov webm mkv avi wmv flv mpg mpeg 3gp mts',
  audio: 'mp3 m4a aac wav ogg oga opus flac wma aiff',
  pdf: 'pdf',
  word: 'doc docx docm odt rtf pages',
  excel: 'xls xlsx xlsm ods numbers csv tsv',
  slides: 'ppt pptx pps ppsx odp key',
  text: 'txt md epub',
  archive: 'zip rar 7z tar gz bz2 xz iso',
}
const KIND_OF = new Map(Object.entries(KINDS).flatMap(([kind, list]) => list.split(' ').map((e) => [e, kind as Kind])))
export const kindOf = (item: Item): Kind => (item.kind === 'folder' ? 'folder' : KIND_OF.get(extension(item.name)) ?? 'other')

// Đang xem ở đâu: một thư mục (số), hoặc một danh sách đặc biệt.
export type Place = number | 'recent' | 'storage' | 'trash'

export const totalSize = (items: Item[]) => items.reduce((sum, i) => sum + i.size, 0)

// Mọi thứ nằm trong một thư mục, kể cả trong các thư mục con. Không tính những gì đã bỏ vào thùng rác.
export function contents<T extends Item>(items: T[], folderId: number): T[] {
  const byParent = Map.groupBy(items.filter((i) => i.deletedAt === null), (i) => i.parentId)
  const inside = (id: number): T[] => (byParent.get(id) ?? []).flatMap((i) => [i, ...(i.kind === 'folder' ? inside(i.id) : [])])
  return inside(folderId)
}

// Thư mục con đứng ngay sau thư mục chứa nó.
export const sortByPath = (a: PlacedItem, b: PlacedItem) => {
  const [x, y] = [[...a.path, a.name], [...b.path, b.name]]
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const order = byName.compare(x[i]!, y[i]!)
    if (order !== 0) return order
  }
  return x.length - y.length
}

// Tạo bộ so sánh một lần rồi dùng lại, nhanh hơn localeCompare khoảng 15 lần.
const byName = new Intl.Collator('vi', { numeric: true, sensitivity: 'base' })
export const sortByName = (a: Item, b: Item) => byName.compare(a.name, b.name)

export function formatSize(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  while (bytes >= 1000 && i < units.length - 1) {
    bytes /= 1000
    i++
  }
  return `${bytes.toLocaleString('vi-VN', { maximumFractionDigits: i > 1 ? 1 : 0 })} ${units[i]}`
}

export const formatCount = (count: number) => count.toLocaleString('vi-VN')
const byTime = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit' })
const byDate = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' })
export const formatDate = (time: number) => byDate.format(time)

// 'Hôm nay, 08:15', 'Hôm qua, 21:40', hoặc '09/12/2026, 08:15'.
export function formatMoment(time: number): string {
  const now = new Date()
  const back = (days: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - days).getTime()
  const day = time >= back(0) ? 'Hôm nay' : time >= back(1) ? 'Hôm qua' : formatDate(time)
  return `${day}, ${byTime.format(time)}`
}

// Viết hoa chữ đầu của thông báo lỗi.
export const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

// Mọi thứ đang dùng trong kho, bỏ qua những gì nằm trong thư mục đã vào thùng rác.
export function placeItems(items: Item[]): PlacedItem[] {
  const byParent = Map.groupBy(items.filter((i) => i.deletedAt === null), (i) => i.parentId)
  const placed: PlacedItem[] = []
  const visit = (parentId: number, path: string[]) => {
    for (const item of byParent.get(parentId) ?? []) {
      placed.push({ ...item, path })
      if (item.kind === 'folder') visit(item.id, [...path, item.name])
    }
  }
  visit(0, [])
  return placed
}

// Mỗi thư mục có bao nhiêu file, kể cả trong các thư mục con.
export function countFiles(items: Item[]): Map<number, number> {
  const byParent = Map.groupBy(items, (i) => i.parentId)
  const counts = new Map<number, number>()
  const count = (id: number): number => {
    const inside = (byParent.get(id) ?? []).filter((i) => i.deletedAt === null)
    const total = inside.reduce((sum, i) => sum + (i.kind === 'file' ? 1 : count(i.id)), 0)
    counts.set(id, total)
    return total
  }
  count(0)
  for (const i of items) if (i.kind === 'folder' && i.deletedAt !== null) count(i.id) // trong thùng rác
  return counts
}

// 'Hôm nay', 'Hôm qua', '7 ngày qua', rồi theo từng tháng.
export function byDay<T extends Item>(items: T[]): Map<string, T[]> {
  const now = new Date()
  const back = (days: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - days).getTime()
  const [today, yesterday, week] = [back(0), back(1), back(7)]
  return Map.groupBy(items, ({ createdAt }) => {
    if (createdAt >= today) return 'Hôm nay'
    if (createdAt >= yesterday) return 'Hôm qua'
    if (createdAt >= week) return '7 ngày qua'
    const day = new Date(createdAt)
    return `Tháng ${day.getMonth() + 1}/${day.getFullYear()}`
  })
}
