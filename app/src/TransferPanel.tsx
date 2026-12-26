import { useRef } from 'react'
import { CloseIcon } from './icons'
import { cancel, clearFinished, resume, useOnline, useTransfers, type Transfer } from './transfers'
import type { Unfinished } from './unfinished'

const percent = (t: Transfer) => Math.floor((t.done / t.size) * 100)

function status(t: Transfer, online: boolean): string {
  if (t.state === 'waiting') return 'Đang chờ'
  if (t.state === 'finished') return t.direction === 'up' ? 'Đã gửi' : 'Đã tải'
  if (t.resume === 'pick') return `Gửi dở ${percent(t)}%`
  if (t.state === 'failed') return t.error ?? 'Lỗi'
  if (!online) return 'Mất mạng, có mạng sẽ chạy tiếp'
  return `${t.direction === 'up' ? 'Gửi' : 'Tải'} ${percent(t)}%`
}

// onPick: người dùng đã chọn lại file cho một lần gửi dở.
export function TransferPanel({ onPick }: { onPick: (upload: Unfinished, file: File) => void }) {
  const transfers = useTransfers()
  const online = useOnline()
  const picker = useRef<HTMLInputElement>(null)
  const picking = useRef<Unfinished>(undefined)
  if (transfers.length === 0) return null
  const active = transfers.filter((t) => t.state === 'waiting' || t.state === 'running').length
  const paused = transfers.filter((t) => t.resume).length

  return (
    <section className="transfers" aria-label="Gửi và tải">
      <header>
        <h2>{active > 0 ? `Còn ${active} file, đừng đóng tab này` : paused > 0 ? `${paused} file chưa xong` : 'Đã xong'}</h2>
        {active === 0 && <button className="tool" aria-label="Đóng" onClick={clearFinished}><CloseIcon /></button>}
      </header>
      <ul>
        {transfers.map((t) => (
          <li key={t.key}>
            <span className="name" title={t.name}>{t.name}</span>
            <span className={t.state === 'failed' && t.resume !== 'pick' ? 'error' : 'caption'}>{status(t, online)}</span>
            {(t.state === 'waiting' || t.state === 'running') && (
              <button className="tool" aria-label={`Huỷ ${t.name}`} title="Huỷ" onClick={() => cancel(t.key)}><CloseIcon /></button>
            )}
            {t.resume && (
              <span className="again">
                {t.resume === 'retry' ? (
                  <button className="plain" onClick={() => resume(t.key)}>{t.direction === 'up' ? 'Gửi tiếp' : 'Tải tiếp'}</button>
                ) : (
                  <button className="plain" onClick={() => { picking.current = t.upload; picker.current?.click() }}>Chọn lại file để gửi tiếp</button>
                )}
                <button className="plain" onClick={() => cancel(t.key)}>Bỏ</button>
              </span>
            )}
            {t.state === 'running' && <progress max={t.size} value={t.done} aria-label={t.name} />}
          </li>
        ))}
      </ul>
      <input
        ref={picker}
        type="file"
        hidden
        aria-label="Chọn lại file"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file && picking.current) onPick(picking.current, file)
          e.target.value = ''
        }}
      />
    </section>
  )
}
