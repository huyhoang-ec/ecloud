import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { dropProps, startDrag } from './drag'
import { FileArt, FolderArt } from './icons'
import { daysLeft, extension, formatDate, formatSize, type Item, type PlacedItem } from './item'
import { thumbUrl } from './thumbs'

interface Props {
  items: (Item | PlacedItem)[]
  showPath: boolean
  layout: 'grid' | 'list'
  selected: Set<number>
  onSelect: (ids: Set<number>) => void
  onOpen: (item: Item) => void
  onMove?: (ids: number[], folderId: number) => void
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
  if (showPath && 'path' in item) return ['Tất cả file', ...item.path].join(' › ')
  if (item.kind === 'folder') return formatDate(item.createdAt)
  return `${formatDate(item.createdAt)} · ${formatSize(item.size)}${item.encrypted ? '' : ' · chưa mã hoá'}`
}

export function Items({ items, showPath, layout, selected, onSelect, onOpen, onMove }: Props) {
  function click(event: MouseEvent, item: Item) {
    // Màn hình cảm ứng: chạm là mở. Dùng chuột: bấm để chọn, bấm đúp để mở.
    if (matchMedia('(pointer: coarse)').matches) return onOpen(item)
    if (event.shiftKey && selected.size > 0) {
      const from = items.findIndex((i) => selected.has(i.id))
      const to = items.indexOf(item)
      return onSelect(new Set(items.slice(Math.min(from, to), Math.max(from, to) + 1).map((i) => i.id)))
    }
    if (event.ctrlKey || event.metaKey) return onSelect(selected.symmetricDifference(new Set([item.id])))
    onSelect(new Set([item.id]))
  }

  function key(event: KeyboardEvent, item: Item) {
    if (event.key !== 'Enter') return
    event.preventDefault()
    onOpen(item)
  }

  return (
    <ul className={layout}>
      {items.map((item) => (
        <li key={item.id}>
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
        </li>
      ))}
    </ul>
  )
}
