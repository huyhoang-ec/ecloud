import { useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from 'react'

interface Props {
  selected: Set<number>
  onSelect: (ids: Set<number>) => void
  onMenu: (x: number, y: number) => void // bấm chuột phải vào chỗ trống
  children: ReactNode
}

// Vùng chứa danh sách. Bấm chỗ trống để bỏ chọn, kéo chuột từ chỗ trống để quét khung chọn.
export function PickArea({ selected, onSelect, onMenu, children }: Props) {
  const area = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; y: number; before: Set<number> } | null>(null) // điểm bắt đầu kéo
  const mouse = useRef({ x: 0, y: 0 })
  const swept = useRef(false)
  const [box, setBox] = useState<{ left: number; top: number; width: number; height: number } | null>(null)

  // Toạ độ tính theo nội dung, nên cuộn trang thì điểm bắt đầu vẫn đúng chỗ.
  function point() {
    const el = area.current!
    const frame = el.getBoundingClientRect()
    return {
      x: Math.min(Math.max(mouse.current.x - frame.left, 0), el.clientWidth) + el.scrollLeft,
      y: Math.min(Math.max(mouse.current.y - frame.top, 0), el.clientHeight) + el.scrollTop,
    }
  }

  function down(event: PointerEvent) {
    swept.current = false
    const el = area.current!
    if (event.button !== 0 || event.pointerType !== 'mouse') return
    if ((event.target as Element).closest('li, button')) return
    if (event.clientX - el.getBoundingClientRect().left >= el.clientWidth) return // đang bấm thanh cuộn
    el.setPointerCapture(event.pointerId)
    mouse.current = { x: event.clientX, y: event.clientY }
    drag.current = { ...point(), before: event.ctrlKey || event.metaKey ? selected : new Set() }
  }

  function sweep() {
    const start = drag.current
    if (!start) return
    const el = area.current!
    const { x, y } = point()
    if (!swept.current && Math.hypot(x - start.x, y - start.y) < 5) return // tay hơi rung, chưa phải kéo
    swept.current = true
    const left = Math.min(start.x, x)
    const top = Math.min(start.y, y)
    const right = Math.max(start.x, x)
    const bottom = Math.max(start.y, y)
    setBox({ left, top, width: right - left, height: bottom - top })

    const frame = el.getBoundingClientRect()
    const touched = new Set<number>()
    for (const li of el.querySelectorAll<HTMLElement>('li[data-id]')) {
      const r = li.getBoundingClientRect()
      const liLeft = r.left - frame.left + el.scrollLeft
      const liTop = r.top - frame.top + el.scrollTop
      if (liLeft < right && liLeft + r.width > left && liTop < bottom && liTop + r.height > top) touched.add(Number(li.dataset.id))
    }
    onSelect(start.before.symmetricDifference(touched)) // giữ Ctrl: mục đã chọn mà quét trúng thì bỏ chọn

    // Kéo ra ngoài mép trên hoặc dưới thì cuộn. Cuộn xong lại gọi hàm này, nên cuộn đến khi hết.
    if (mouse.current.y > frame.bottom) el.scrollTop += 12
    if (mouse.current.y < frame.top) el.scrollTop -= 12
  }

  function click(event: MouseEvent) {
    if (swept.current || event.ctrlKey || event.metaKey) return
    if (!(event.target as Element).closest('li')) onSelect(new Set())
  }

  return (
    <div
      className="content"
      ref={area}
      onPointerDown={down}
      onPointerMove={(e) => {
        mouse.current = { x: e.clientX, y: e.clientY }
        sweep()
      }}
      onLostPointerCapture={() => {
        drag.current = null
        setBox(null)
      }}
      onScroll={sweep}
      onClick={click}
      onContextMenu={(e) => {
        e.preventDefault()
        onMenu(e.clientX, e.clientY)
      }}
    >
      {children}
      {box && <div className="sweep" style={box} />}
    </div>
  )
}
