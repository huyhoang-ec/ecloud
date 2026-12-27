import { useState } from 'react'
import { requestBackup, useBackupStatus } from './backup'
import { dropProps } from './drag'
import { FolderArt, NextIcon, RepeatIcon, RiskIcon, SafeIcon } from './icons'
import { formatCount, formatMoment, formatSize, sortByName, type Item, type Place } from './item'

export function BackupStatus() {
  const { at, running, error } = useBackupStatus()
  const [title, note] = running
    ? ['Đang sao lưu sổ', 'Chờ một chút']
    : error
      ? ['Sao lưu sổ bị lỗi', 'Bấm để thử lại']
      : at
        ? ['Đã sao lưu sổ', formatMoment(new Date(at).getTime())]
        : ['Chưa sao lưu sổ', 'Bấm để sao lưu']
  return (
    <button
      className={['backup', running && 'running', error && !running && 'bad'].filter(Boolean).join(' ')}
      disabled={running}
      title={error || 'Bấm để sao lưu ngay'}
      onClick={() => void requestBackup()}
    >
      {!running && (error || !at) ? <RiskIcon /> : <SafeIcon />}
      <span><strong>{title}</strong><small>{note}</small></span>
      <RepeatIcon />
    </button>
  )
}

interface Props {
  folders: Item[]
  counts: Map<number, number> // số file trong từng thư mục
  current: Place
  used: number // tổng dung lượng đang nằm trên Telegram
  trashed: number // số mục trong thùng rác
  openIds: number[] // các thư mục chứa thư mục đang xem, luôn mở sẵn
  onMove: (ids: number[], folderId: number) => void
  onGo: () => void // bấm vào một chỗ, kể cả chỗ đang mở
}

export function Sidebar({ folders, counts, current, used, trashed, openIds, onMove, onGo }: Props) {
  const [toggled, setToggled] = useState<Record<number, boolean>>({})

  const link = (place: Place, href: string, name: string, count: string, drop?: object) => (
    <a href={href} aria-label={name} title={name} aria-current={current === place ? 'page' : undefined} onClick={onGo} {...drop}>
      {typeof place === 'number' && place !== 0 && <FolderArt />}
      <span>{name}</span>
      {count && <small>{count}</small>}
    </a>
  )

  const branch = (parentId: number, depth: number) =>
    folders
      .filter((f) => f.parentId === parentId)
      .sort(sortByName)
      .map((folder) => {
        const hasChildren = folders.some((f) => f.parentId === folder.id)
        const open = toggled[folder.id] ?? openIds.includes(folder.id)
        return (
          <li key={folder.id}>
            <div className="row" style={{ paddingLeft: depth * 16 }}>
              {hasChildren && (
                <button
                  className={open ? 'twist open' : 'twist'}
                  aria-label={`${open ? 'Thu gọn' : 'Mở rộng'} ${folder.name}`}
                  aria-expanded={open}
                  onClick={() => setToggled({ ...toggled, [folder.id]: !open })}
                >
                  <NextIcon />
                </button>
              )}
              {link(folder.id, `#/folder/${folder.id}`, folder.name, formatCount(counts.get(folder.id) ?? 0), dropProps(folder.id, onMove))}
            </div>
            {hasChildren && open && <ul>{branch(folder.id, depth + 1)}</ul>}
          </li>
        )
      })

  return (
    <nav className="sidebar" aria-label="Thư mục">
      <p className="brand">ecloud</p>
      {link(0, '#/', 'Tất cả file', '', dropProps(0, onMove))}
      {link('recent', '#/recent', 'Gần đây', '')}
      {link('storage', '#/storage', 'Dung lượng', used > 0 ? formatSize(used) : '')}
      {link('trash', '#/trash', 'Thùng rác', trashed > 0 ? formatCount(trashed) : '')}
      <ul className="tree">{branch(0, 0)}</ul>
    </nav>
  )
}
