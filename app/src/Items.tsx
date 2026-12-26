import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { dropProps, startDrag } from './drag'
import { FileArt, FolderArt, MoreIcon } from './icons'
import { daysLeft, extension, formatDate, formatSize, type Item, type PlacedItem } from './item'
import { isElsewhere, nextIndex } from './keys'
import { thumbUrl } from './thumbs'

interface Props {
  items: (Item | PlacedItem)[]
  showPath: boolean
  layout: 'grid' | 'list'
  selected: Set<number>
  cut: Set<number> // đang chờ dán sang chỗ khác, nên hiện mờ đi
  onSelect: (ids: Set<number>) => void
  onOpen: (item: Item) => void
  onMove?: (ids: number[], folderId: number) => void
  onMenu: (item: Item, x: number, y: number) => void
}

export const Art = ({ item }: { item: Item }) => {
  if (item.kind === 'folder') return <FolderArt />
  if (item.thumb !== null) return <Thumb key={item.thumb} messageId={item.thumb} label={extension(item.name)} />
  return <FileArt label={extension(item.name)} />
}

// Chỉ lấy ảnh khi nó sắp hiện ra trên màn hình.
function Thumb({ messageId, label }: { messageId: number; label: string }) {
  const [url, setUrl] = useState('')
  const box = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    let gone = false
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return
      observer.disconnect()
      thumbUrl(messageId).then((u) => { if (!gone) setUrl(u) }, () => {})
    }, { rootMargin: '300px' })
    observer.observe(box.current!.firstElementChild!) // thẻ span không có khung riêng, nên theo dõi hình bên trong
    return () => {
      gone = true
      observer.disconnect()
    }
  }, [messageId])

  if (url) return <img className="thumb" src={url} alt="" draggable={false} />
  return <span ref={box}><FileArt label={label} /></span>
}

function caption(item: Item | PlacedItem, showPath: boolean): string {
  if (item.deletedAt !== null) return `còn ${daysLeft(item)} ngày`
  const about = item.kind === 'folder' ? formatDate(item.createdAt) : `${formatDate(item.createdAt)} · ${formatSize(item.size)}${item.encrypted ? '' : ' · chưa mã hoá'}`
  return showPath && 'path' in item ? `${['Tất cả file', ...item.path].join(' › ')} · ${about}` : about
}

export function Items({ items, showPath, layout, selected, cut, onSelect, onOpen, onMove, onMenu }: Props) {
  const last = useRef(0) // mục vừa bấm gần nhất, là đầu của dãy khi giữ Shift
  const list = useRef<HTMLUListElement>(null)

  function toggle(item: Item) {
    last.current = item.id
    onSelect(selected.symmetricDifference(new Set([item.id])))
  }

  // Các mục từ mục vừa bấm gần nhất đến mục này. Mục đó không còn được chọn thì tính từ mục được chọn đầu tiên.
  function rangeTo(item: Item): Set<number> | null {
    const from = selected.has(last.current) ? items.findIndex((i) => i.id === last.current) : items.findIndex((i) => selected.has(i.id))
    if (from < 0) return null
    return between(from, items.indexOf(item))
  }

  const between = (a: number, b: number) => new Set(items.slice(Math.min(a, b), Math.max(a, b) + 1).map((i) => i.id))

  function tick(shift: boolean, item: Item) {
    const range = shift && rangeTo(item)
    if (range) onSelect(selected.union(range))
    else toggle(item)
  }

  function click(event: MouseEvent, item: Item) {
    // Màn hình cảm ứng: chạm là mở. Dùng chuột: bấm để chọn, bấm đúp để mở.
    if (matchMedia('(pointer: coarse)').matches) return onOpen(item)
    const range = event.shiftKey && rangeTo(item)
    if (range) return onSelect(range)
    if (event.ctrlKey || event.metaKey) return toggle(item)
    last.current = item.id
    onSelect(new Set([item.id]))
  }

  function key(event: KeyboardEvent, item: Item) {
    if (event.key !== 'Enter') return
    event.preventDefault()
    onOpen(item)
  }

  // Phím mũi tên, Home, End: đi từ mục đang đứng. Giữ Shift thì chọn cả dãy từ mục bấm gần nhất.
  useEffect(() => {
    const press = (event: globalThis.KeyboardEvent) => {
      if (isElsewhere(event) || event.ctrlKey || event.metaKey || event.altKey) return
      const rows = [...list.current!.children] as HTMLElement[]
      const indexOf = (id: number) => items.findIndex((i) => i.id === id)
      let from = rows.findIndex((row) => row.contains(document.activeElement))
      if (from < 0) from = indexOf(last.current)
      if (from < 0) from = items.findIndex((i) => selected.has(i.id))
      const columns = rows.filter((row) => row.offsetTop === rows[0]!.offsetTop).length
      const to = nextIndex(event.key, from, items.length, columns)
      if (to === null) return
      event.preventDefault()
      if (!event.shiftKey) last.current = items[to]!.id
      else if (!selected.has(last.current)) last.current = items[Math.max(from, 0)]!.id
      onSelect(between(indexOf(last.current), to))
      rows[to]!.querySelector<HTMLElement>('.item')!.focus() // tự cuộn tới mục đó, và Enter sẽ mở nó
    }
    addEventListener('keydown', press)
    return () => removeEventListener('keydown', press)
  })

  return (
    <ul ref={list} className={selected.size > 0 ? `${layout} picking` : layout}>
      {items.map((item) => (
        <li
          key={item.id}
          data-id={item.id}
          className={cut.has(item.id) ? 'cut' : undefined}
          onContextMenu={(e) => {
            e.preventDefault()
            e.stopPropagation()
            onMenu(item, e.clientX, e.clientY)
          }}
        >
          <button
            className="item"
            title={item.name}
            aria-pressed={selected.has(item.id)}
            draggable={onMove !== undefined}
            onDragStart={(e) => startDrag(e, selected.has(item.id) ? [...selected] : [item.id])}
            onClick={(e) => click(e, item)}
            onDoubleClick={() => onOpen(item)}
            onKeyDown={(e) => key(e, item)}
            {...(item.kind === 'folder' && onMove ? dropProps(item.id, onMove) : {})}
          >
            <span className="picture"><Art item={item} /></span>
            <span className="name">{item.name}</span>
            <span className="caption">{caption(item, showPath)}</span>
          </button>
          <input
            type="checkbox"
            className="tick"
            aria-label={`Chọn ${item.name}`}
            checked={selected.has(item.id)}
            onChange={(e) => tick((e.nativeEvent as globalThis.MouseEvent).shiftKey, item)}
          />
          <button
            className="more"
            aria-label={`Thao tác với ${item.name}`}
            title="Thao tác"
            onClick={(e) => {
              const { left, bottom } = e.currentTarget.getBoundingClientRect()
              onMenu(item, left, bottom)
            }}
          >
            <MoreIcon />
          </button>
        </li>
      ))}
    </ul>
  )
}
