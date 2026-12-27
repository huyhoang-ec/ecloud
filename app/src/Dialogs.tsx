import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { FolderArt } from './icons'
import { formatSize, sortByName, type Item } from './item'
import { findOrphans, removeOrphans } from './orphans'

export function Modal({ title, action, disabled, onSubmit, onClose, children }: {
  title: string
  action: string
  disabled?: boolean
  onSubmit: () => Promise<void>
  onClose: () => void
  children: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [error, setError] = useState('')
  useEffect(() => dialog.current?.showModal(), [])

  async function submit(event: FormEvent) {
    event.preventDefault()
    try {
      await onSubmit()
      dialog.current?.close()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  return (
    <dialog className="modal" ref={dialog} aria-label={title} onClose={onClose}>
      <form onSubmit={submit}>
        <h2>{title}</h2>
        {children}
        <p className="error" role="alert">{error}</p>
        <footer>
          <button type="button" className="plain" onClick={() => dialog.current?.close()}>Huỷ</button>
          <button className="primary" disabled={disabled}>{action}</button>
        </footer>
      </form>
    </dialog>
  )
}

// Dọn đoạn rác: tìm trước, cho xem bao nhiêu, bấm xác nhận mới xoá.
export function OrphanDialog({ onDone, onClose }: { onDone: (count: number) => void; onClose: () => void }) {
  const [found, setFound] = useState<{ ids: number[]; size: number }>()
  const [error, setError] = useState('')
  useEffect(() => { findOrphans().then(setFound, (e: Error) => setError(e.message)) }, [])

  return (
    <Modal
      title="Dọn đoạn rác trên Telegram"
      action="Xoá hẳn"
      disabled={!found || found.ids.length === 0}
      onSubmit={async () => {
        await removeOrphans(found!.ids)
        onDone(found!.ids.length)
      }}
      onClose={onClose}
    >
      {error ? (
        <p className="error" role="alert">Không tìm được: {error}</p>
      ) : !found ? (
        <p role="status">Đang tìm…</p>
      ) : found.ids.length === 0 ? (
        <p role="status">Không có đoạn rác nào.</p>
      ) : (
        <>
          <p role="status">
            Có {found.ids.length} đoạn, {formatSize(found.size)}, không file nào trong kho dùng tới.
            Đây thường là phần còn lại của những lần gửi bị ngắt hơn một tuần trước.
          </p>
          <p>
            <strong>Xoá là mất hẳn.</strong> Nếu vừa khôi phục kho từ một bản sao lưu cũ, đừng dọn:
            file gửi sau bản sao lưu đó cũng nằm trong số này.
          </p>
        </>
      )}
    </Modal>
  )
}

export function NameDialog({ title, action, initial, onSubmit, onClose }: {
  title: string
  action: string
  initial: string
  onSubmit: (name: string) => Promise<void>
  onClose: () => void
}) {
  const [name, setName] = useState(initial)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    // Bôi đen phần tên, chừa lại đuôi file.
    const dot = initial.lastIndexOf('.')
    input.current?.focus()
    input.current?.setSelectionRange(0, dot > 0 ? dot : initial.length)
  }, [])

  return (
    <Modal title={title} action={action} disabled={name.trim() === ''} onSubmit={() => onSubmit(name)} onClose={onClose}>
      <input ref={input} aria-label="Tên" value={name} onChange={(e) => setName(e.target.value)} />
    </Modal>
  )
}

export function MoveDialog({ items, folders, onSubmit, onClose }: {
  items: Item[]
  folders: Item[]
  onSubmit: (folderId: number) => Promise<void>
  onClose: () => void
}) {
  const [target, setTarget] = useState<number | null>(null)
  const moving = new Set(items.map((i) => i.id))

  // Bỏ qua chính các thư mục đang chuyển, và mọi thứ bên trong chúng.
  const options = (parentId: number, depth: number): { id: number; name: string; depth: number }[] =>
    folders
      .filter((f) => f.parentId === parentId && !moving.has(f.id))
      .sort(sortByName)
      .flatMap((f) => [{ id: f.id, name: f.name, depth }, ...options(f.id, depth + 1)])

  return (
    <Modal
      title={items.length === 1 ? `Chuyển "${items[0]!.name}"` : `Chuyển ${items.length} mục`}
      action="Chuyển"
      disabled={target === null}
      onSubmit={() => onSubmit(target!)}
      onClose={onClose}
    >
      <div className="targets">
        {[{ id: 0, name: 'Tất cả file', depth: 0 }, ...options(0, 1)].map((f) => (
          <label key={f.id} style={{ paddingLeft: 12 + f.depth * 18 }}>
            <input type="radio" name="target" checked={target === f.id} onChange={() => setTarget(f.id)} />
            {f.id !== 0 && <FolderArt />}
            {f.name}
          </label>
        ))}
      </div>
    </Modal>
  )
}
