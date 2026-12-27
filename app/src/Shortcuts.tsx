import { Fragment, useEffect, useRef } from 'react'

const GROUPS: [title: string, keys: [key: string, does: string][]][] = [
  ['Chọn', [
    ['← ↑ ↓ →', 'Sang mục kế bên'],
    ['Shift + mũi tên', 'Chọn thêm nhiều mục'],
    ['Home, End', 'Về mục đầu, mục cuối'],
    ['Ctrl + A', 'Chọn tất cả'],
    ['Esc', 'Bỏ chọn'],
  ]],
  ['Với mục đang chọn', [
    ['Enter', 'Mở'],
    ['D', 'Tải về'],
    ['F2', 'Đổi tên'],
    ['M', 'Chuyển tới thư mục khác'],
    ['Ctrl + X, Ctrl + V', 'Cắt, rồi dán vào thư mục đang mở'],
    ['Chuột phải', 'Mở menu thao tác'],
    ['Delete', 'Bỏ vào thùng rác'],
    ['R', 'Khôi phục (trong thùng rác)'],
    ['Ctrl + Z', 'Hoàn tác khi vừa bỏ vào thùng rác'],
  ]],
  ['Trong kho', [
    ['U', 'Gửi file lên'],
    ['N', 'Thư mục mới'],
    ['/', 'Tìm trong kho'],
    ['V', 'Đổi dạng lưới, danh sách'],
    ['L', 'Lọc theo ngày, dung lượng'],
    ['I', 'Mở bảng chi tiết'],
    ['?', 'Mở bảng này'],
  ]],
  ['Khi xem trước', [
    ['← →', 'File trước, file sau'],
    ['Phím cách', 'Dừng, phát video'],
    ['D', 'Tải về'],
    ['Esc', 'Đóng'],
  ]],
]

export function ShortcutDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => dialog.current?.showModal(), [])

  return (
    <dialog className="modal shortcuts" ref={dialog} aria-label="Phím tắt" onClose={onClose}>
      <h2>Phím tắt</h2>
      <div className="groups">
        {GROUPS.map(([title, keys]) => (
          <section key={title}>
            <h3>{title}</h3>
            <dl>
              {keys.map(([key, does]) => (
                <Fragment key={key}>
                  <dt><kbd>{key}</kbd></dt>
                  <dd>{does}</dd>
                </Fragment>
              ))}
            </dl>
          </section>
        ))}
      </div>
      <footer><button className="primary" onClick={() => dialog.current?.close()}>Đóng</button></footer>
    </dialog>
  )
}
