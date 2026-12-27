// Phím này không dành cho danh sách file: đang mở hộp thoại, đang gõ chữ, hoặc đang chọn trong ô sắp xếp.
export function isElsewhere(event: KeyboardEvent): boolean {
  if (event.isComposing || document.querySelector('dialog[open]')) return true
  const target = event.target
  return target instanceof HTMLSelectElement || (target instanceof HTMLInputElement && target.type !== 'checkbox')
}

// Bấm phím này thì từ mục thứ `from` sang mục thứ mấy. null: không phải phím di chuyển.
// `boxes` là chỗ của từng mục trên màn hình. from = -1: chưa đứng ở mục nào, nên bắt đầu từ mục đầu tiên.
export function nextIndex(key: string, from: number, boxes: { left: number; top: number; width: number }[]): number | null {
  const last = boxes.length - 1
  if (key === 'Home') return 0
  if (key === 'End') return last
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(key)) return null
  if (from < 0) return 0
  if (key === 'ArrowLeft') return Math.max(from - 1, 0)
  if (key === 'ArrowRight') return Math.min(from + 1, last)

  // Lên, xuống: sang hàng kế bên, lấy mục thẳng hàng nhất. Ô thư mục và ô file rộng khác nhau nên không đếm cột được.
  const here = boxes[from]!
  const down = key === 'ArrowDown'
  const beyond = boxes.flatMap((b, i) => ((down ? b.top > here.top + 1 : b.top < here.top - 1) ? [i] : []))
  if (beyond.length === 0) return from
  const line = boxes[down ? beyond[0]! : beyond.at(-1)!]!.top
  const middle = (b: typeof here) => b.left + b.width / 2
  const away = (i: number) => Math.abs(middle(boxes[i]!) - middle(here))
  return beyond.filter((i) => Math.abs(boxes[i]!.top - line) <= 1).reduce((a, b) => (away(b) < away(a) ? b : a))
}
