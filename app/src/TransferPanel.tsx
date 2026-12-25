import { CloseIcon } from './icons'
import { cancel, clearFinished, useTransfers, type Transfer } from './transfers'

function status(t: Transfer): string {
  if (t.state === 'waiting') return 'Đang chờ'
  if (t.state === 'finished') return t.direction === 'up' ? 'Đã gửi' : 'Đã tải'
  if (t.state === 'failed') return t.error ?? 'Lỗi'
  return `${t.direction === 'up' ? 'Gửi' : 'Tải'} ${Math.floor((t.done / t.size) * 100)}%`
}

export function TransferPanel() {
  const transfers = useTransfers()
  if (transfers.length === 0) return null
  const active = transfers.filter((t) => t.state === 'waiting' || t.state === 'running').length

  return (
    <section className="transfers" aria-label="Gửi và tải">
      <header>
        <h2>{active > 0 ? `Còn ${active} file, đừng đóng tab này` : 'Đã xong'}</h2>
        {active === 0 && <button className="tool" aria-label="Đóng" onClick={clearFinished}><CloseIcon /></button>}
      </header>
      <ul>
        {transfers.map((t) => (
          <li key={t.key}>
            <span className="name" title={t.name}>{t.name}</span>
            <span className={t.state === 'failed' ? 'error' : 'caption'}>{status(t)}</span>
            {(t.state === 'waiting' || t.state === 'running') && (
              <button className="tool" aria-label={`Huỷ ${t.name}`} title="Huỷ" onClick={() => cancel(t.key)}><CloseIcon /></button>
            )}
            {t.state === 'running' && <progress max={t.size} value={t.done} aria-label={t.name} />}
          </li>
        ))}
      </ul>
    </section>
  )
}
