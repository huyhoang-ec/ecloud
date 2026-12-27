// Lọc danh sách theo loại, ngày gửi lên và dung lượng.
import { CloseIcon } from './icons'
import { formatCount, KIND_NAMES, kindOf, type Item, type Kind } from './item'

const MB = 1_000_000
export const DAYS = { today: 'Hôm nay', week: '7 ngày qua', month: '30 ngày qua', year: 'Năm nay' }
export const SIZES = { small: 'Dưới 10 MB', medium: '10 MB đến 100 MB', large: '100 MB đến 1 GB', huge: 'Trên 1 GB' }

export interface Filter {
  kinds: Kind[] // trống là mọi loại
  date: keyof typeof DAYS | ''
  size: keyof typeof SIZES | ''
  folder: number | null // chỉ tìm trong thư mục này, 0 là cả kho. null: theo chỗ đang mở
}

export const NO_FILTER: Filter = { kinds: [], date: '', size: '', folder: null }
export const isFiltering = (f: Filter) => f.kinds.length > 0 || f.date !== '' || f.size !== '' || f.folder !== null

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
  folderName: string // tên thư mục đang tìm bên trong, trống là không giới hạn
  onChange: (filter: Filter) => void
}

export function FilterBar({ filter, items, folderName, onChange }: Props) {
  const counts = Map.groupBy(items, kindOf)
  const count = (kind: Kind) => counts.get(kind)?.length ?? 0
  const { kinds } = filter
  // Loại đang chọn thì luôn hiện, để biết vì sao danh sách trống.
  const present = (Object.keys(KIND_NAMES) as Kind[]).filter((kind) => count(kind) > 0 || kinds.includes(kind))
  const toggle = (kind: Kind) =>
    onChange({ ...filter, kinds: kinds.includes(kind) ? kinds.filter((k) => k !== kind) : [...kinds, kind] })

  // Điều kiện chọn trong bảng tìm nâng cao: luôn hiện ở đây, bấm là bỏ.
  const chip = (name: string, without: Partial<Filter>) => (
    <button className="chip" title="Bỏ điều kiện này" aria-label={`Bỏ điều kiện ${name}`} onClick={() => onChange({ ...filter, ...without })}>
      {name}<CloseIcon />
    </button>
  )

  return (
    <div className="filters" role="group" aria-label="Bộ lọc">
      {folderName !== '' && chip(`Trong ${folderName}`, { folder: null })}
      {filter.date !== '' && chip(DAYS[filter.date], { date: '' })}
      {filter.size !== '' && chip(SIZES[filter.size], { size: '' })}
      <div className="kinds" role="group" aria-label="Loại">
        <button aria-pressed={kinds.length === 0} onClick={() => onChange({ ...filter, kinds: [] })}>
          <b>Tất cả</b> <span>{formatCount(items.length)}</span>
        </button>
        {present.map((kind) => (
          <button key={kind} aria-pressed={kinds.includes(kind)} onClick={() => toggle(kind)}>
            <b>{KIND_NAMES[kind]}</b> <span>{formatCount(count(kind))}</span>
          </button>
        ))}
      </div>

    </div>
  )
}
