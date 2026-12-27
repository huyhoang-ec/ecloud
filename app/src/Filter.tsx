// Lọc danh sách theo loại, ngày gửi lên và dung lượng.
import { KIND_NAMES, kindOf, type Item, type Kind } from './item'

const MB = 1_000_000
const DAYS = { today: 'Hôm nay', week: '7 ngày qua', month: '30 ngày qua', year: 'Năm nay' }
const SIZES = { small: 'Dưới 10 MB', medium: '10 MB đến 100 MB', large: '100 MB đến 1 GB', huge: 'Trên 1 GB' }

export interface Filter {
  kinds: Kind[] // trống là mọi loại
  date: keyof typeof DAYS | ''
  size: keyof typeof SIZES | ''
}

export const NO_FILTER: Filter = { kinds: [], date: '', size: '' }
export const isFiltering = (f: Filter) => f.kinds.length > 0 || f.date !== '' || f.size !== ''

function since(date: keyof typeof DAYS): number {
  const now = new Date()
  const back = (days: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - days).getTime()
  if (date === 'today') return back(0)
  if (date === 'week') return back(7)
  if (date === 'month') return back(30)
  return new Date(now.getFullYear(), 0, 1).getTime()
}

function sizeOf(item: Item): keyof typeof SIZES {
  if (item.size < 10 * MB) return 'small'
  if (item.size < 100 * MB) return 'medium'
  return item.size < 1000 * MB ? 'large' : 'huge'
}

export function filterItems<T extends Item>(items: T[], filter: Filter): T[] {
  if (!isFiltering(filter)) return items
  const start = filter.date === '' ? 0 : since(filter.date)
  return items.filter(
    (i) =>
      (filter.kinds.length === 0 || filter.kinds.includes(kindOf(i))) &&
      i.createdAt >= start &&
      (filter.size === '' || (i.kind === 'file' && sizeOf(i) === filter.size)),
  )
}

interface Props {
  filter: Filter
  items: Item[] // những mục hợp với mọi điều kiện khác, chưa xét loại
  more: boolean // hiện thêm phần lọc theo ngày và dung lượng
  onChange: (filter: Filter) => void
}

export function FilterBar({ filter, items, more, onChange }: Props) {
  const counts = Map.groupBy(items, kindOf)
  const count = (kind: Kind) => counts.get(kind)?.length ?? 0
  const { kinds } = filter
  // Loại đang chọn thì luôn hiện, để biết vì sao danh sách trống.
  const present = (Object.keys(KIND_NAMES) as Kind[]).filter((kind) => count(kind) > 0 || kinds.includes(kind))
  const toggle = (kind: Kind) =>
    onChange({ ...filter, kinds: kinds.includes(kind) ? kinds.filter((k) => k !== kind) : [...kinds, kind] })

  if (!more && present.length === 0) return null

  const pick = (key: 'date' | 'size', label: string, any: string, options: Record<string, string>) => (
    <select
      aria-label={label}
      className={filter[key] === '' ? undefined : 'on'}
      value={filter[key]}
      onChange={(e) => onChange({ ...filter, [key]: e.target.value })}
    >
      <option value="">{any}</option>
      {Object.entries(options).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
    </select>
  )

  return (
    <div className="filters" role="group" aria-label="Bộ lọc">
      <div className="kinds" role="group" aria-label="Loại">
        <button aria-pressed={kinds.length === 0} onClick={() => onChange({ ...filter, kinds: [] })}>
          Tất cả <span>{items.length.toLocaleString('vi-VN')}</span>
        </button>
        {present.map((kind) => (
          <button key={kind} aria-pressed={kinds.includes(kind)} onClick={() => toggle(kind)}>
            {KIND_NAMES[kind]} <span>{count(kind).toLocaleString('vi-VN')}</span>
          </button>
        ))}
      </div>
      {more && pick('date', 'Ngày gửi lên', 'Mọi ngày', DAYS)}
      {more && pick('size', 'Dung lượng', 'Mọi dung lượng', SIZES)}
      {more && isFiltering(filter) && <button className="plain" onClick={() => onChange(NO_FILTER)}>Bỏ lọc</button>}
    </div>
  )
}
