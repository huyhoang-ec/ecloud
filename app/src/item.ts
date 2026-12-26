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

// Trình duyệt tự xem bên trong để biết kiểu nén, nên mov và m4v khai là mp4 cũng được.
const VIDEO_TYPES: Record<string, string> = {
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/mp4', webm: 'video/webm',
}
export const videoType = (item: { name: string; kind?: string }): string | undefined =>
  item.kind === 'folder' ? undefined : VIDEO_TYPES[extension(item.name)]

export const sortByName = (a: Item, b: Item) =>
  a.name.localeCompare(b.name, 'vi', { numeric: true, sensitivity: 'base' })

export function formatSize(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  while (bytes >= 1000 && i < units.length - 1) {
    bytes /= 1000
    i++
  }
  return `${bytes.toLocaleString('vi-VN', { maximumFractionDigits: i > 1 ? 1 : 0 })} ${units[i]}`
}

export const formatDate = (time: number) => new Date(time).toLocaleDateString('vi-VN')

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
