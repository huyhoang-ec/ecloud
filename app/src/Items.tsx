import { memo, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { dropProps, startDrag } from './drag'
import { FileArt, FolderArt, MoreIcon, PlayIcon } from './icons'
import { byDay, daysLeft, extension, formatCount, formatDate, formatSize, KIND_NAMES, kindOf, type Item, type PlacedItem } from './item'
import { isElsewhere, nextIndex } from './keys'
import { matches } from './search'
import { thumbUrl } from './thumbs'

interface Props {
  items: (Item | PlacedItem)[]
  showPath: boolean
  query: string // đang tìm chữ gì, để tô màu trong tên
  counts: Map<number, number> // số file trong từng thư mục
  days: boolean // dạng lưới thì chia theo ngày gửi lên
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
  return <span ref={box} className="wait"><FileArt label={label} /></span>
}

function about(item: Item | PlacedItem, showPath: boolean): string {
  if (item.deletedAt !== null) return `còn ${daysLeft(item)} ngày`
  const text = showPath && 'path' in item ? item.path.join(' / ') || 'Tất cả file' : KIND_NAMES[kindOf(item)]
  return item.kind === 'folder' || item.encrypted ? text : `${text}, chưa mã hoá`
}

// Tên file, với những chữ đang tìm được tô màu.
function Name({ text, query }: { text: string; query: string }) {
  if (query === '') return text
  const parts: ReactNode[] = []
  let at = 0
  for (const [from, to] of matches(text, query)) {
    parts.push(text.slice(at, from), <mark key={from}>{text.slice(from, to)}</mark>)
    at = to
  }
  return <>{parts}{text.slice(at)}</>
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
  query: string
  count: number // số file bên trong, nếu là thư mục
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
  a.picked === b.picked && a.cut === b.cut && a.showPath === b.showPath && a.movable === b.movable &&
  a.query === b.query && a.count === b.count && sameItem(a.item, b.item)

// Chỉ vẽ lại khi chính mục này thay đổi, để thư mục hàng nghìn file vẫn nhanh.
const Row = memo(function Row({ item, showPath, query, count, picked, cut, movable, actions }: RowProps) {
  return (
    <li
      data-id={item.id}
      className={[picked && 'on', cut && 'cut'].filter(Boolean).join(' ') || undefined}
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
        <span className="picture">
          <Art item={item} />
          {kindOf(item) === 'video' && <span className="play"><PlayIcon /></span>}
        </span>
        <span className="name"><Name text={item.name} query={query} /></span>
        <span className="facts">
          <span className={item.deletedAt === null && (item.kind === 'folder' || item.encrypted) ? 'about' : 'about note'}>{about(item, showPath)}</span>
          <span>{formatDate(item.createdAt)}</span>
          <span className="size">{item.kind === 'folder' ? <>{formatCount(count)}<i> file</i></> : formatSize(item.size)}</span>
        </span>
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

interface Group {
  title: string
  style: string
  items: (Item | PlacedItem)[]
}

// Dạng lưới: thư mục đứng riêng ở trên, rồi tới file, có thể chia theo ngày.
function groupItems(items: (Item | PlacedItem)[], layout: 'grid' | 'list', days: boolean): Group[] {
  if (layout === 'list') return [{ title: '', style: 'list', items }]
  const folders = items.filter((i) => i.kind === 'folder')
  const files = items.filter((i) => i.kind === 'file')
  const parts = days ? [...byDay(files)] : [['', files] as const]
  return [
    { title: '', style: 'grid folders', items: folders },
    ...parts.map(([title, group]) => ({ title, style: 'grid', items: group })),
  ].filter((g) => g.items.length > 0)
}

export function Items({ items: given, showPath, query, counts, days, layout, selected, cut, onSelect, onOpen, onMove, onMenu }: Props) {
  const last = useRef(0) // mục vừa bấm gần nhất, là đầu của dãy khi giữ Shift
  const list = useRef<HTMLDivElement>(null)
  const groups = useMemo(() => groupItems(given, layout, days), [given, layout, days])
  const items = useMemo(() => groups.flatMap((g) => g.items), [groups]) // đúng thứ tự trên màn hình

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
      const rows = [...list.current!.querySelectorAll<HTMLElement>('li')]
      const indexOf = (id: number) => items.findIndex((i) => i.id === id)
      let from = rows.findIndex((row) => row.contains(document.activeElement))
      if (from < 0) from = indexOf(last.current)
      if (from < 0) from = items.findIndex((i) => selected.has(i.id))
      const to = nextIndex(event.key, from, rows.map((row) => row.getBoundingClientRect()))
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
    <div ref={list} className={selected.size > 0 ? 'picking' : undefined}>
      {groups.map((group) => (
        <section key={group.style + group.title} aria-label={group.title || undefined}>
          {group.title && <h2>{group.title}</h2>}
          <ul className={group.style}>
            {group.items.map((item) => (
              <Row
                key={item.id}
                item={item}
                showPath={showPath}
                query={query}
                count={counts.get(item.id) ?? 0}
                picked={selected.has(item.id)}
                cut={cut.has(item.id)}
                movable={onMove !== undefined}
                actions={actions}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
