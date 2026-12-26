import { CloseIcon } from './icons'
import type { ReactNode } from 'react'
import { contents, daysLeft, formatSize, KIND_NAMES, kindOf, totalSize, type Item } from './item'
import { Art } from './Items'

const fullDate = (time: number) => new Date(time).toLocaleString('vi-VN', { dateStyle: 'medium', timeStyle: 'short' })

function summary(items: Item[]): string {
  const files = items.filter((i) => i.kind === 'file').length
  const folders = items.length - files
  return [`${files} file`, ...(folders > 0 ? [`${folders} thư mục`] : [])].join(', ')
}

// Bảng bên phải: thông tin của mục đang chọn. Chưa chọn gì thì là của thư mục đang xem.
export function Details({ picked, all, title, folderId, onClose }: {
  picked: (Item & { path?: string[] })[] // path: tên các thư mục chứa nó
  all: Item[]
  title: string
  folderId: number | null // null: không phải đang ở một thư mục
  onClose: () => void
}) {
  const one = picked.length === 1 ? picked[0]! : null

  function covered(): Item[] {
    if (one) return one.kind === 'folder' ? contents(all, one.id) : [one]
    if (picked.length > 0) return picked.flatMap((i) => [i, ...(i.kind === 'folder' ? contents(all, i.id) : [])])
    return folderId === null ? [] : contents(all, folderId)
  }
  // Chọn cả thư mục lẫn file bên trong nó (khi đang tìm) thì chỉ đếm một lần.
  const items = [...new Map(covered().map((i) => [i.id, i])).values()]

  const rows: [string, ReactNode][] = []
  if (one) rows.push(['Loại', KIND_NAMES[kindOf(one)]])
  if (picked.length > 1) rows.push(['Tổng cộng', summary(items)])
  else if (one?.kind === 'folder' || (!one && folderId !== null)) rows.push(['Bên trong', summary(items)])
  if (picked.length > 0 || folderId !== null) rows.push(['Dung lượng', formatSize(totalSize(items))])
  if (one) {
    rows.push([one.kind === 'file' ? 'Gửi lên lúc' : 'Tạo lúc', fullDate(one.createdAt)])
    if (one.deletedAt !== null) rows.push(['Thùng rác', `còn ${daysLeft(one)} ngày`])
    else if (one.path) rows.push(['Nằm trong', <a href={`#/${one.parentId === 0 ? '' : `folder/${one.parentId}`}`}>{['Tất cả file', ...one.path].join(' › ')}</a>])
    if (one.kind === 'file') rows.push(['Mã hoá', one.encrypted ? 'Có' : 'Chưa, file gửi lên trước khi có mã hoá'])
  }

  return (
    <aside className="details" aria-label="Chi tiết">
      <header>
        <h2>{one ? one.name : picked.length > 1 ? `${picked.length} mục` : title}</h2>
        <button className="tool" aria-label="Đóng chi tiết" title="Đóng (I)" onClick={onClose}><CloseIcon /></button>
      </header>
      {one && <div className="picture"><Art item={one} /></div>}
      {rows.length > 0 ? (
        <dl>{rows.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
      ) : (
        <p className="caption">Chọn một mục để xem chi tiết.</p>
      )}
    </aside>
  )
}
