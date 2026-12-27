// Ô tìm ở đầu trang: những từ vừa tìm, và bảng tìm nâng cao.
import { useEffect, useRef, useState, type RefObject } from 'react'
import { DAYS, isFiltering, NO_FILTER, SIZES, type Filter } from './Filter'
import { ClockIcon, CloseIcon, SearchIcon, TuneIcon } from './icons'
import { formatCount, KIND_NAMES, sortByPath, type Kind, type PlacedItem } from './item'

const KEY = 'searches'
const KEEP = 5

function readRecent(): string[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]') as string[]
  } catch {
    return []
  }
}
export const forgetSearches = () => localStorage.removeItem(KEY)

interface Props {
  box: RefObject<HTMLInputElement | null>
  query: string
  placeholder: string
  filter: Filter
  folders: PlacedItem[]
  scope: number // đang tìm trong thư mục nào, 0 là cả kho
  found: number | null // số mục khớp, null: chưa tìm hay lọc gì
  open: boolean // đang mở bảng tìm nâng cao
  advanced: boolean // có nút mở bảng đó
  onOpen: (open: boolean) => void
  onQuery: (query: string) => void
  onFilter: (filter: Filter) => void
  onClear: () => void
  onEnter: () => void
}

export function SearchBar({ box, query, placeholder, filter, folders, scope, found, open, advanced, onOpen, onQuery, onFilter, onClear, onEnter }: Props) {
  const root = useRef<HTMLDivElement>(null)
  const tune = useRef<HTMLButtonElement>(null)
  const first = useRef<HTMLSelectElement>(null)
  const [recent, setRecent] = useState(readRecent)
  const [asking, setAsking] = useState(false) // vừa bấm vào ô tìm còn trống

  useEffect(() => {
    if (!open) return
    first.current?.focus()
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) onOpen(false) }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])

  function keep(list: string[]) {
    setRecent(list)
    localStorage.setItem(KEY, JSON.stringify(list))
  }
  // Chỉ nhớ những lần tìm có kết quả.
  function remember() {
    const text = query.trim()
    if (text.length < 2 || !found) return
    keep([text, ...recent.filter((r) => r.toLowerCase() !== text.toLowerCase())].slice(0, KEEP))
  }
  function close() {
    onOpen(false)
    tune.current?.focus()
  }

  const { kinds } = filter
  const narrowed = filter.date !== '' || filter.size !== '' || filter.folder !== null
  const choose = (label: string, value: string, any: string, options: Record<string, string>, change: (value: string) => void) => (
    <label>
      <span>{label}</span>
      <select ref={label === 'Loại file' ? first : undefined} value={value} onChange={(e) => change(e.target.value)}>
        <option value="">{any}</option>
        {Object.entries(options).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </select>
    </label>
  )

  return (
    <div
      className="search"
      ref={root}
      onBlur={(e) => {
        if (root.current?.contains(e.relatedTarget)) return
        setAsking(false)
        remember()
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return
        e.stopPropagation()
        close()
      }}
    >
      <label title="Tìm trong kho (/)">
        <SearchIcon />
        <input
          ref={box}
          type="search"
          aria-label="Tìm trong toàn bộ kho"
          placeholder={placeholder}
          value={query}
          onFocus={() => setAsking(true)}
          onClick={() => setAsking(true)}
          onChange={(e) => { setAsking(true); onOpen(false); onQuery(e.target.value) }}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !open) { setAsking(false); onClear() }
            if (e.key === 'Enter') { setAsking(false); remember(); onEnter() }
          }}
        />
      </label>
      {(query !== '' || filter.folder !== null) && (
        <button className="tool" title="Xoá ô tìm (Esc)" aria-label="Xoá ô tìm" onClick={() => { remember(); onClear(); box.current?.focus() }}><CloseIcon /></button>
      )}
      {advanced && (
        <button
          ref={tune}
          className={narrowed ? 'tool tune on' : 'tool tune'}
          title="Tìm nâng cao (L)"
          aria-label="Tìm nâng cao"
          aria-expanded={open}
          onClick={() => onOpen(!open)}
        >
          <TuneIcon />
        </button>
      )}

      {open && advanced ? (
        <div className="panel" role="group" aria-label="Tìm nâng cao">
          <div className="fields">
            {choose('Loại file', kinds.length > 1 ? 'many' : kinds[0] ?? '', 'Mọi loại',
              kinds.length > 1 ? { many: `${kinds.length} loại`, ...KIND_NAMES } : KIND_NAMES,
              (v) => { if (v !== 'many') onFilter({ ...filter, kinds: v === '' ? [] : [v as Kind] }) })}
            <label>
              <span>Trong thư mục</span>
              <select value={scope} onChange={(e) => onFilter({ ...filter, folder: Number(e.target.value) })}>
                <option value={0}>Cả kho</option>
                {folders.toSorted(sortByPath).map((f) => <option key={f.id} value={f.id}>{[...f.path, f.name].join(' / ')}</option>)}
              </select>
            </label>
            {choose('Ngày gửi lên', filter.date, 'Mọi ngày', DAYS, (v) => onFilter({ ...filter, date: v as Filter['date'] }))}
            {choose('Dung lượng', filter.size, 'Mọi dung lượng', SIZES, (v) => onFilter({ ...filter, size: v as Filter['size'] }))}
          </div>
          <footer>
            {isFiltering(filter) && <button className="plain" onClick={() => onFilter(NO_FILTER)}>Bỏ lọc</button>}
            <button className="primary" onClick={close}>{found === null ? 'Xong' : `Xem ${formatCount(found)} mục`}</button>
          </footer>
        </div>
      ) : asking && query === '' && recent.length > 0 && (
        // Giữ con trỏ trong ô tìm, để bấm xong là gõ tiếp được.
        <div className="panel recent" role="group" aria-label="Tìm gần đây" onMouseDown={(e) => e.preventDefault()}>
          <p>Tìm gần đây <button onClick={() => keep([])}>Xoá</button></p>
          {recent.map((text) => (
            <button key={text} onClick={() => { onQuery(text); box.current?.focus() }}><ClockIcon /><span>{text}</span></button>
          ))}
        </div>
      )}
    </div>
  )
}
