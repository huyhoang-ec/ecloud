import { memo, useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent, type RefObject } from 'react'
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

interface Actions {
  click(event: MouseEvent, item: Item): void
  key(event: KeyboardEvent, item: Item): void
  tick(shift: boolean, item: Item): void
  drag(event: DragEvent, item: Item): void
  open(item: Item): void
  move(ids: number[], folderId: number): void
  menu(item: Item, x: number, y: number): void
}

interface RowProps {
  item: Item | PlacedItem
  showPath: boolean
  picked: boolean
  cut: boolean
  movable: boolean
  actions: RefObject<Actions> // luôn là bản mới nhất, nên không cần vẽ lại dòng khi nó đổi
}

// Sổ thay đổi thì mọi mục là object mới, nên phải so từng giá trị bên trong.
function sameItem(a: Item | PlacedItem, b: Item | PlacedItem): boolean {
  if (a === b) return true
  const { path: from = [], ...x } = a as PlacedItem
  const { path: to = [], ...y } = b as PlacedItem
  return from.join('/') === to.join('/') && (Object.keys(y) as (keyof Item)[]).every((k) => x[k] === y[k])
}
const sameRow = (a: RowProps, b: RowProps) =>
  a.picked === b.picked && a.cut === b.cut && a.showPath === b.showPath && a.movable === b.movable && sameItem(a.item, b.item)

// Chỉ vẽ lại khi chính mục này thay đổi, để thư mục hàng nghìn file vẫn nhanh.
const Row = memo(function Row({ item, showPath, picked, cut, movable, actions }: RowProps) {
  return (
    <li
      data-id={item.id}
      className={cut ? 'cut' : undefined}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
        actions.current.menu(item, e.clientX, e.clientY)
      }}
    >
      <button
        className="item"
        title={item.name}
        aria-pressed={picked}
        draggable={movable}
        onDragStart={(e) => actions.current.drag(e, item)}
        onClick={(e) => actions.current.click(e, item)}
        onDoubleClick={() => actions.current.open(item)}
        onKeyDown={(e) => actions.current.key(e, item)}
        {...(item.kind === 'folder' && movable ? dropProps(item.id, (ids, to) => actions.current.move(ids, to)) : {})}
      >
        <span className="picture"><Art item={item} /></span>
        <span className="name">{item.name}</span>
        <span className="caption">{caption(item, showPath)}</span>
      </button>
      <input
        type="checkbox"
        className="tick"
        aria-label={`Chọn ${item.name}`}
        checked={picked}
        onChange={(e) => actions.current.tick((e.nativeEvent as globalThis.MouseEvent).shiftKey, item)}
      />
      <button
        className="more"
        aria-label={`Thao tác với ${item.name}`}
        title="Thao tác"
        onClick={(e) => {
          const { left, bottom } = e.currentTarget.getBoundingClientRect()
          actions.current.menu(item, left, bottom)
        }}
      >
        <MoreIcon />
      </button>
    </li>
  )
}, sameRow)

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
    return between(from, items.findIndex((i) => i.id === item.id))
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

  const actions = useRef<Actions>(null!)
  actions.current = {
    click, key, tick,
    drag: (event, item) => startDrag(event, selected.has(item.id) ? [...selected] : [item.id]),
    open: onOpen,
    move: (ids, folderId) => onMove?.(ids, folderId),
    menu: onMenu,
  }

  return (
    <ul ref={list} className={selected.size > 0 ? `${layout} picking` : layout}>
      {items.map((item) => (
        <Row
          key={item.id}
          item={item}
          showPath={showPath}
          picked={selected.has(item.id)}
          cut={cut.has(item.id)}
          movable={onMove !== undefined}
          actions={actions}
        />
      ))}
    </ul>
  )
}
