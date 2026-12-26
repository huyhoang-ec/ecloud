// Phím này không dành cho danh sách file: đang mở hộp thoại, đang gõ chữ, hoặc đang chọn trong ô sắp xếp.
export function isElsewhere(event: KeyboardEvent): boolean {
  if (event.isComposing || document.querySelector('dialog[open]')) return true
  const target = event.target
  return target instanceof HTMLSelectElement || (target instanceof HTMLInputElement && target.type !== 'checkbox')
}

// Bấm phím này thì từ mục thứ `from` sang mục thứ mấy. null: không phải phím di chuyển.
// `columns` là số mục trên một hàng. from = -1: chưa đứng ở mục nào, nên bắt đầu từ mục đầu tiên.
export function nextIndex(key: string, from: number, count: number, columns: number): number | null {
  const last = count - 1
  const steps: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }
  if (key === 'Home') return 0
  if (key === 'End') return last
  const step = steps[key]
  if (step === undefined) return null
  if (from < 0) return 0
  const to = from + step
  if (to < 0) return from
  if (to <= last) return to
  // Hàng cuối bị thiếu: còn hàng bên dưới thì xuống mục cuối cùng.
  return Math.floor(from / columns) < Math.floor(last / columns) ? last : from
}
