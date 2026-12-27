import { formatCount, formatSize, KIND_NAMES, kindOf, totalSize, type Item, type Kind } from './item'

// Đầu trang Dung lượng: tổng cộng, và từng loại file chiếm bao nhiêu.
export function StorageSummary({ all, placed, onPick }: { all: Item[]; placed: Item[]; onPick: (kind: Kind) => void }) {
  const files = all.filter((i) => i.kind === 'file')
  const live = placed.filter((i) => i.kind === 'file')
  const trashed = totalSize(files) - totalSize(live)
  const kinds = [...Map.groupBy(live, kindOf)].map(([kind, items]) => ({ kind, count: items.length, size: totalSize(items) })).sort((a, b) => b.size - a.size)

  return (
    <section className="storage" aria-label="Dung lượng đã dùng">
      <p>
        <strong>{formatSize(totalSize(files))}</strong> trên Telegram, {formatCount(files.length)} file
        {trashed > 0 && <span className="caption"> (thùng rác chiếm {formatSize(trashed)})</span>}
      </p>
      <ul>
        {kinds.map(({ kind, count, size }) => (
          <li key={kind}>
            <button title={`Chỉ xem ${KIND_NAMES[kind].toLowerCase()}`} onClick={() => onPick(kind)}>
              <span>{KIND_NAMES[kind]}</span>
              <strong>{formatSize(size)}</strong>
              <span className="caption">{formatCount(count)} file</span>
            </button>
          </li>
        ))}
      </ul>
      <h2>File lớn nhất</h2>
    </section>
  )
}
