import { useEffect, useRef, useState } from 'react'
import { addThumb, openImage } from './files'
import { BackIcon, CloseIcon, DownloadIcon, NextIcon } from './icons'
import { formatDate, formatSize, imageType, type Item } from './item'
import { Art } from './Items'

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
        if (e.key === 'ArrowLeft' && previous) onChange(previous)
        if (e.key === 'ArrowRight' && next) onChange(next)
      }}
    >
      <header>
        <button className="tool" aria-label="Đóng" onClick={() => dialog.current?.close()}><CloseIcon /></button>
        <p>
          <strong>{item.name}</strong>
          <span>{formatDate(item.createdAt)} · {formatSize(item.size)}{!item.encrypted && ' · chưa mã hoá'}</span>
        </p>
        <button className="tool" aria-label="Tải về" title="Tải về" onClick={() => onSave(item)}><DownloadIcon /></button>
      </header>
      <div className="stage">
        <button className="tool" aria-label="File trước" disabled={!previous} onClick={() => previous && onChange(previous)}><BackIcon /></button>
        {imageType(item) ? (
          <Picture key={item.id} item={item} onThumb={onThumb} />
        ) : (
          <div className="no-preview">
            <Art item={item} />
            <p>Chưa xem trước được loại file này</p>
            <button className="primary" onClick={() => onSave(item)}>Tải về</button>
          </div>
        )}
        <button className="tool" aria-label="File sau" disabled={!next} onClick={() => next && onChange(next)}><NextIcon /></button>
      </div>
    </dialog>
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
