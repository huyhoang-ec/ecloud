// Tìm kiếm không cần gõ dấu, và xếp kết quả sát nhất lên đầu.
import type { PlacedItem } from './item'

// 'Đà Lạt' thành 'da lat'
export function fold(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').trim()
}

// Số càng nhỏ càng sát với từ cần tìm. null là không khớp.
function rank(item: PlacedItem, query: string, words: string[]): number | null {
  const name = fold(item.name)
  const path = fold(item.path.join(' '))
  // Mọi từ phải có mặt trong tên file hoặc tên thư mục chứa nó, ít nhất một từ nằm trong tên file.
  if (!words.every((w) => name.includes(w) || path.includes(w))) return null
  if (!words.some((w) => name.includes(w))) return null

  if (name === query || name.replace(/\.[^.]+$/, '') === query) return 0
  if (name.startsWith(query)) return 1
  if (name.includes(' ' + query)) return 2
  if (name.includes(query)) return 3
  return words.every((w) => name.includes(w)) ? 4 : 5
}

export function search(items: PlacedItem[], text: string, limit = 100): PlacedItem[] {
  const query = fold(text).replace(/\s+/g, ' ')
  if (query === '') return []
  const words = query.split(' ')
  const typed = text.trim().toLowerCase().normalize('NFC')

  return items
    .flatMap((item) => {
      const score = rank(item, query, words)
      // Cùng mức thì cái nào khớp cả dấu được lên trước: gõ 'má' thì 'má' đứng trước 'ma'.
      const accent = item.name.toLowerCase().includes(typed) ? 0 : 0.5
      return score === null ? [] : [{ item, score: score + accent }]
    })
    .sort((a, b) => a.score - b.score || a.item.name.localeCompare(b.item.name, 'vi', { numeric: true }))
    .slice(0, limit)
    .map((found) => found.item)
}
