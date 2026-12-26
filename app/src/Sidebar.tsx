import { useState } from 'react'
import { requestBackup, useBackupStatus } from './backup'
import { dropProps } from './drag'
import { ClockIcon, DriveIcon, FolderArt, NextIcon, StorageIcon, TrashIcon } from './icons'
import { formatSize, sortByName, type Item, type Place } from './item'

function BackupStatus() {
  const { at, running, error } = useBackupStatus()
  const time = at && new Date(at).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })
  return (
    <button className="plain backup" disabled={running} title={error || 'Bấm để sao lưu ngay'} onClick={() => void requestBackup()}>
      {running ? 'Đang sao lưu sổ…' : error ? 'Sao lưu sổ bị lỗi, bấm để thử lại' : time ? `Sao lưu sổ: ${time}` : 'Chưa sao lưu sổ'}
    </button>
  )
}

interface Props {
  folders: Item[]
  current: Place
  used: number // tổng dung lượng đang nằm trên Telegram
  openIds: number[] // các thư mục chứa thư mục đang xem, luôn mở sẵn
  onMove: (ids: number[], folderId: number) => void
  onShortcuts: () => void
  onLogout: () => void
}

export function Sidebar({ folders, current, used, openIds, onMove, onShortcuts, onLogout }: Props) {
  const [toggled, setToggled] = useState<Record<number, boolean>>({})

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
              {hasChildren ? (
                <button
                  className={open ? 'twist open' : 'twist'}
                  aria-label={`${open ? 'Thu gọn' : 'Mở rộng'} ${folder.name}`}
                  aria-expanded={open}
                  onClick={() => setToggled({ ...toggled, [folder.id]: !open })}
                >
                  <NextIcon />
                </button>
              ) : (
                <span className="twist" />
              )}
              <a
                href={`#/folder/${folder.id}`}
                aria-current={current === folder.id ? 'page' : undefined}
                {...dropProps(folder.id, onMove)}
              >
                <FolderArt />
                <span>{folder.name}</span>
              </a>
            </div>
            {hasChildren && open && <ul>{branch(folder.id, depth + 1)}</ul>}
          </li>
        )
      })

  return (
    <nav className="sidebar" aria-label="Thư mục">
      <p className="brand">edrive</p>
      <a href="#/" aria-label="Tất cả file" aria-current={current === 0 ? 'page' : undefined} {...dropProps(0, onMove)}>
        <DriveIcon />
        <span>Tất cả file</span>
      </a>
      <a href="#/recent" aria-label="Gần đây" aria-current={current === 'recent' ? 'page' : undefined}>
        <ClockIcon />
        <span>Gần đây</span>
      </a>
      <a href="#/storage" aria-label="Dung lượng" aria-current={current === 'storage' ? 'page' : undefined}>
        <StorageIcon />
        <span>Dung lượng</span>
        {used > 0 && <small>{formatSize(used)}</small>}
      </a>
      <a href="#/trash" aria-label="Thùng rác" aria-current={current === 'trash' ? 'page' : undefined}>
        <TrashIcon />
        <span>Thùng rác</span>
      </a>
      <h2>Thư mục</h2>
      <ul className="tree">{branch(0, 0)}</ul>
      <BackupStatus />
      <button className="plain keys" title="Phím tắt (?)" onClick={onShortcuts}>Phím tắt</button>
      <button className="plain logout" onClick={onLogout}>Đăng xuất</button>
    </nav>
  )
}
