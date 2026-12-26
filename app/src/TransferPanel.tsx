import { useRef, useState } from 'react'
import { pickFiles, reopen } from './handles'
import { CloseIcon, FoldIcon, PauseIcon, PlayIcon } from './icons'
import {
  clearFinished, drop, isActive, loseHandle, pause, pauseAll, resume, resumeAll, useOnline, useTransfers, type Transfer,
} from './transfers'
import type { Unfinished } from './unfinished'

const percent = (done: number, size: number) => `${Math.floor((done / Math.max(size, 1)) * 100)}%`

function timeLeft(seconds: number): string {
  const minutes = Math.ceil(seconds / 60)
  if (minutes <= 1) return 'còn dưới 1 phút'
  if (minutes < 60) return `còn ${minutes} phút`
  return `còn ${Math.floor(minutes / 60)} giờ ${minutes % 60} phút`
}

function status(t: Transfer, online: boolean): string {
  if (t.state === 'waiting') return 'Đang chờ'
  if (t.state === 'finished') return t.direction === 'up' ? 'Đã gửi' : 'Đã tải'
  if (t.state === 'paused') return `Tạm dừng ${percent(t.done, t.size)}`
  if (t.resume === 'pick') return t.error ?? `Gửi dở ${percent(t.done, t.size)}`
  if (t.state === 'failed') return t.error ?? 'Lỗi'
  if (!online) return 'Mất mạng, có mạng sẽ chạy tiếp'
  return [
    `${t.direction === 'up' ? 'Gửi' : 'Tải'} ${percent(t.done, t.size)}`,
    t.files && `${t.files.done}/${t.files.total} file`,
    t.left !== undefined && timeLeft(t.left),
  ].filter(Boolean).join(' · ')
}

function title(transfers: Transfer[], folded: boolean): string {
  const active = transfers.filter(isActive)
  const unfinished = transfers.filter((t) => t.resume).length
  if (active.length > 0 && folded) {
    const sum = (of: 'done' | 'size') => active.reduce((total, t) => total + t[of], 0)
    return `Còn ${active.length} file · ${percent(sum('done'), sum('size'))}`
  }
  if (active.length > 0) return `Còn ${active.length} file, đừng đóng tab này`
  return unfinished > 0 ? `${unfinished} file chưa xong` : 'Đã xong'
}

// onPick: người dùng đã chọn lại file cho một lần gửi dở.
export function TransferPanel({ onPick }: { onPick: (upload: Unfinished, file: File) => void }) {
  const transfers = useTransfers()
  const online = useOnline()
  const [folded, setFolded] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const picking = useRef<Unfinished>(undefined)
  if (transfers.length === 0) return null

  // Có vé thì mở lại đúng file cũ. Không có thì nhờ người dùng chọn lại.
  function sendAgain(t: Transfer) {
    const upload = t.upload!
    if (upload.handle) {
      reopen(upload.handle, upload.size).then(
        (file) => { if (file) onPick(upload, file) },
        (e: Error) => loseHandle(t.key, e.message),
      )
    } else {
      picking.current = upload
      picker.current?.click()
    }
  }
  const picked = ([file]: File[]) => { if (file && picking.current) onPick(picking.current, file) }

  const active = transfers.some(isActive)
  const paused = transfers.some((t) => t.state === 'paused')

  return (
    <section className="transfers" aria-label="Gửi và tải">
      <header>
        <h2>{title(transfers, folded)}</h2>
        {active && <button className="tool" aria-label="Tạm dừng tất cả" title="Tạm dừng tất cả" onClick={pauseAll}><PauseIcon /></button>}
        {!active && paused && <button className="tool" aria-label="Chạy tiếp tất cả" title="Chạy tiếp tất cả" onClick={resumeAll}><PlayIcon /></button>}
        <button
          className={folded ? 'tool unfold' : 'tool'}
          aria-label={folded ? 'Mở rộng bảng' : 'Thu gọn bảng'}
          title={folded ? 'Mở rộng' : 'Thu gọn'}
          aria-expanded={!folded}
          onClick={() => setFolded(!folded)}
        >
          <FoldIcon />
        </button>
        {!active && !transfers.some((t) => t.resume) && (
          <button className="tool" aria-label="Đóng" title="Đóng" onClick={clearFinished}><CloseIcon /></button>
        )}
      </header>
      <ul hidden={folded}>
        {transfers.map((t) => (
          <li key={t.key}>
            <span className="name" title={t.name}>{t.name}</span>
            {isActive(t) && (
              <button className="tool" aria-label={`Tạm dừng ${t.name}`} title="Tạm dừng" onClick={() => pause(t.key)}><PauseIcon /></button>
            )}
            {t.state === 'running' && <progress max={t.size} value={t.done} aria-label={t.name} />}
            <span className={t.state === 'failed' && (t.error || t.resume !== 'pick') ? 'error' : isActive(t) ? 'caption under' : 'caption'}>
              {status(t, online)}
            </span>
            {t.resume && (
              <span className="again">
                {t.resume === 'retry' ? (
                  <button className="plain" onClick={() => resume(t.key)}>{t.direction === 'up' ? 'Gửi tiếp' : 'Tải tiếp'}</button>
                ) : (
                  <button className="plain" onClick={() => sendAgain(t)}>{t.upload?.handle ? 'Gửi tiếp' : 'Chọn lại file để gửi tiếp'}</button>
                )}
                <button className="plain" title="Bỏ hẳn, xoá phần đã làm" onClick={() => drop(t.key)}>Bỏ</button>
              </span>
            )}
          </li>
        ))}
      </ul>
      <input
        ref={picker}
        type="file"
        hidden
        aria-label="Chọn lại file"
        onClick={(e) => pickFiles(e, picked)}
        onChange={(e) => {
          picked([...(e.target.files ?? [])])
          e.target.value = ''
        }}
      />
    </section>
  )
}
