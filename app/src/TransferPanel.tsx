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

function title(transfers: Transfer[]): string {
  const active = transfers.filter(isActive)
  const unfinished = transfers.filter((t) => t.resume).length
  if (active.length > 0) {
    const ways = [active.some((t) => t.direction === 'up') && 'gửi', active.some((t) => t.direction === 'down') && 'tải']
    return `Đang ${ways.filter(Boolean).join(', ')} ${active.length} file`
  }
  return unfinished > 0 ? `${unfinished} file chưa xong` : 'Đã xong'
}

// Tính chung cho cả lượt: những file đang chạy, đang chờ, và đã xong kể từ khi lượt này bắt đầu.
function overall(transfers: Transfer[], before: Set<Transfer['key']>) {
  const active = transfers.filter(isActive)
  const finished = transfers.filter((t) => t.state === 'finished' && !before.has(t.key))
  const size = totalOf(active, (t) => t.size) + totalOf(finished, (t) => t.size)
  const done = totalOf(active, (t) => t.done) + totalOf(finished, (t) => t.size)
  const speed = totalOf(active, (t) => (t.left ? (t.size - t.done) / t.left : 0)) // byte mỗi giây
  return { size, done, left: speed > 0 ? (size - done) / speed : undefined }
}
const totalOf = (list: Transfer[], value: (t: Transfer) => number) => list.reduce((sum, t) => sum + value(t), 0)

// onPick: người dùng đã chọn lại file cho một lần gửi dở.
export function TransferPanel({ onPick }: { onPick: (upload: Unfinished, file: File) => void }) {
  const transfers = useTransfers()
  const online = useOnline()
  const [choice, setChoice] = useState<boolean>() // người dùng đã tự mở hay thu gọn chưa
  const before = useRef(new Set<Transfer['key']>()) // các file đã xong từ những lượt trước
  const picker = useRef<HTMLInputElement>(null)
  const picking = useRef<Unfinished>(undefined)
  if (transfers.length === 0) {
    if (choice !== undefined) setChoice(undefined) // lượt sau lại bắt đầu gọn
    return null
  }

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
  // Bình thường chỉ hiện dòng tóm tắt. Có file cần người dùng xử lý thì tự mở ra, và để yên tới khi người dùng thu gọn.
  if (choice === undefined && transfers.some((t) => t.resume || t.state === 'failed')) setChoice(false)
  const folded = choice ?? true
  if (!active) before.current = new Set(transfers.map((t) => t.key))
  const { size, done, left } = overall(transfers, before.current)

  return (
    <section className="transfers" aria-label="Gửi và tải">
      <header>
        <h2>{title(transfers)}</h2>
        {active && <button className="tool" aria-label="Tạm dừng tất cả" title="Tạm dừng tất cả" onClick={pauseAll}><PauseIcon /></button>}
        {!active && paused && <button className="tool" aria-label="Chạy tiếp tất cả" title="Chạy tiếp tất cả" onClick={resumeAll}><PlayIcon /></button>}
        <button
          className={folded ? 'tool unfold' : 'tool'}
          aria-label={folded ? 'Mở rộng bảng' : 'Thu gọn bảng'}
          title={folded ? 'Xem từng file' : 'Thu gọn'}
          aria-expanded={!folded}
          onClick={() => setChoice(!folded)}
        >
          <FoldIcon />
        </button>
        {!active && !transfers.some((t) => t.resume) && (
          <button className="tool" aria-label="Đóng" title="Đóng" onClick={clearFinished}><CloseIcon /></button>
        )}
      </header>
      {active && (
        <>
          <progress max={Math.max(size, 1)} value={done} aria-label="Tất cả" />
          <p className="caption">
            {online ? [percent(done, size), left !== undefined && timeLeft(left)].filter(Boolean).join(', ') : 'Mất mạng, có mạng sẽ chạy tiếp'}
            <br />
            Đừng đóng tab này
          </p>
        </>
      )}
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
