import { useEffect, useRef, useState } from 'react'
import { addThumb, openImage } from './files'
import { BackIcon, CloseIcon, DownloadIcon, NextIcon } from './icons'
import { audioType, formatDate, formatSize, imageType, isPdf, isText, videoType, type Item } from './item'
import { Art } from './Items'
import { openPdf, openText, PDF_LIMIT, TEXT_LIMIT } from './open'
import { openVideo, type Playable } from './video'

interface Props {
  files: Item[] // các file cùng danh sách, để bấm qua lại
  item: Item
  onChange: (item: Item) => void
  onClose: () => void
  onSave: (item: Item) => void
  onThumb: (item: Item) => void
}

export function Preview({ files, item, onChange, onClose, onSave, onThumb }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const index = files.findIndex((f) => f.id === item.id)
  const previous = files[index - 1]
  const next = files[index + 1]

  useEffect(() => dialog.current?.showModal(), [])

  return (
    <dialog
      className="preview"
      ref={dialog}
      aria-label={item.name}
      onClose={onClose}
      onKeyDown={(e) => {
        if (e.ctrlKey || e.metaKey || e.altKey) return
        if (e.key.toLowerCase() === 'd' && !e.shiftKey && !e.repeat) onSave(item)
        if (e.target instanceof HTMLMediaElement) return // đang ở trong video thì mũi tên là để tua, phím cách đã có sẵn
        const video = e.currentTarget.querySelector<HTMLMediaElement>('video, audio')
        if (e.key === ' ' && video) {
          e.preventDefault()
          if (e.repeat) return
          if (video.paused) video.play().catch(() => {})
          else video.pause()
        }
        if (e.key === 'ArrowLeft' && previous) onChange(previous)
        if (e.key === 'ArrowRight' && next) onChange(next)
      }}
      // Firefox bấm nút đang đứng (thường là nút Đóng) khi nhả phím cách, nên chặn cả lúc nhả.
      onKeyUp={(e) => { if (e.key === ' ' && !(e.target instanceof HTMLMediaElement) && e.currentTarget.querySelector('video, audio')) e.preventDefault() }}
    >
      <header>
        <button className="tool" aria-label="Đóng" onClick={() => dialog.current?.close()}><CloseIcon /></button>
        <p>
          <strong>{item.name}</strong>
          <span>{formatDate(item.createdAt)} · {formatSize(item.size)}{!item.encrypted && ' · chưa mã hoá'}</span>
        </p>
        <button className="tool" aria-label="Tải về" title="Tải về (D)" onClick={() => onSave(item)}><DownloadIcon /></button>
      </header>
      <div className="stage">
        <button className="tool" aria-label="File trước" disabled={!previous} onClick={() => previous && onChange(previous)}><BackIcon /></button>
        {imageType(item) ? (
          <Picture key={item.id} item={item} onThumb={onThumb} />
        ) : videoType(item) || audioType(item) ? (
          <Media key={item.id} item={item} onSave={onSave} />
        ) : isPdf(item) || isText(item) ? (
          <Document key={item.id} item={item} onSave={onSave} />
        ) : (
          <NoPreview item={item} reason="Chưa xem trước được loại file này" onSave={onSave} />
        )}
        <button className="tool" aria-label="File sau" disabled={!next} onClick={() => next && onChange(next)}><NextIcon /></button>
      </div>
    </dialog>
  )
}

function NoPreview({ item, reason, onSave }: { item: Item; reason: string; onSave: (item: Item) => void }) {
  return (
    <div className="no-preview">
      <Art item={item} />
      <p role="alert">{reason}</p>
      <button className="primary" onClick={() => onSave(item)}>Tải về</button>
    </div>
  )
}

// PDF mở bằng khung xem có sẵn của trình duyệt. File chữ thì hiện nguyên văn.
function Document({ item, onSave }: { item: Item; onSave: (item: Item) => void }) {
  const [url, setUrl] = useState('')
  const [text, setText] = useState<string>()
  const [error, setError] = useState('')

  useEffect(() => {
    const pdf = isPdf(item)
    if (pdf && !navigator.pdfViewerEnabled) return setError('Trình duyệt này không mở được PDF ngay trong trang. Hãy tải về để xem.')
    const limit = pdf ? PDF_LIMIT : TEXT_LIMIT
    if (item.size > limit) return setError(`File lớn hơn ${formatSize(limit)}, hãy tải về để xem.`)
    const stop = new AbortController()
    let made = ''
    const open = pdf
      ? openPdf(item, stop.signal).then((blob) => {
          if (stop.signal.aborted) return
          made = URL.createObjectURL(blob)
          setUrl(made)
        })
      : openText(item, stop.signal).then((found) => { if (!stop.signal.aborted) setText(found) })
    open.catch((e: Error) => { if (!stop.signal.aborted) setError(`Không mở được file: ${e.message}`) })
    return () => {
      stop.abort()
      URL.revokeObjectURL(made)
    }
  }, [item.id])

  if (error) return <NoPreview item={item} reason={error} onSave={onSave} />
  if (url) return <iframe className="paper-view" src={url} title={item.name} />
  if (text !== undefined) return <pre className="paper-view" tabIndex={0} aria-label={item.name}>{text}</pre>
  return <p className="loading" role="status">Đang lấy file từ Telegram…</p>
}

// Video và nhạc: phát tới đâu lấy tới đó.
function Media({ item, onSave }: { item: Item; onSave: (item: Item) => void }) {
  const [video, setVideo] = useState<Playable>()
  const [error, setError] = useState('')
  const what = videoType(item) ? 'video' : 'nhạc'
  const unsupported = `Trình duyệt này không phát được ${what} này. Hãy tải về để ${videoType(item) ? 'xem' : 'nghe'}.`

  useEffect(() => {
    const stop = new AbortController()
    openVideo(item, stop.signal).then(
      (opened) => { if (!stop.signal.aborted) setVideo(opened) },
      (e: Error) => { if (!stop.signal.aborted) setError(`Không phát được ${what}: ${e.message}`) },
    )
    return () => stop.abort()
  }, [item.id])

  if (error) return <NoPreview item={item} reason={error} onSave={onSave} />
  if (!video) return <p className="loading" role="status">Đang lấy {what} từ Telegram…</p>
  const failed = () => setError(video.problem() ? `Không phát được ${what}: ${video.problem()}` : unsupported)
  if (audioType(item)) {
    return (
      <div className="no-preview">
        <Art item={item} />
        <audio src={video.url} controls autoPlay controlsList="nodownload" aria-label={item.name} onError={failed} />
      </div>
    )
  }
  return (
    <video
      className="photo"
      src={video.url}
      controls
      autoPlay
      playsInline
      controlsList="nodownload"
      aria-label={item.name}
      // Có tiếng mà không có hình: trình duyệt không hiểu kiểu nén hình của video này.
      onLoadedMetadata={(e) => { if (e.currentTarget.videoWidth === 0) setError(unsupported) }}
      onError={failed}
    />
  )
}

function Picture({ item, onThumb }: { item: Item; onThumb: (item: Item) => void }) {
  const [url, setUrl] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    const stop = new AbortController()
    let made = ''
    openImage(item, stop.signal)
      .then((blob) => {
        if (stop.signal.aborted) return
        made = URL.createObjectURL(blob)
        setUrl(made)
        if (item.thumb === null) addThumb(item, blob).then(onThumb, () => {})
      })
      .catch((e: Error) => {
        if (!stop.signal.aborted) setError(e.message)
      })
    return () => {
      stop.abort()
      URL.revokeObjectURL(made)
    }
  }, [item.id])

  if (error) return <p className="loading" role="alert">Không mở được ảnh: {error}</p>
  if (!url) return <p className="loading" role="status">Đang lấy ảnh từ Telegram…</p>
  return <img className="photo" src={url} alt={item.name} onError={() => setError('ảnh bị hỏng hoặc sai định dạng')} />
}
