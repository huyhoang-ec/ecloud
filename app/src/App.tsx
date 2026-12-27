import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { backUpIfOld } from './backup'
import * as catalog from './catalog'
import { Details } from './Details'
import { Modal, MoveDialog, NameDialog, OrphanDialog } from './Dialogs'
import { dropProps, isFileDrag } from './drag'
import { FilterBar, filterItems, isFiltering, NO_FILTER, type Filter } from './Filter'
import { placeFound, readDrop, readPicked, type Found, type Placed } from './folders'
import { leave } from './Gate'
import { pickFiles } from './handles'
import {
  BackIcon, DownloadIcon, FilterIcon, FolderUpIcon, GridIcon, InfoIcon, ListIcon, MoveIcon, NewFolderIcon, RenameIcon, RestoreIcon,
  SearchIcon, SelectAllIcon, TrashIcon, UploadIcon,
} from './icons'
import { contents, formatSize, placeItems, sortByName, totalSize, TRASH_DAYS, type Item, type Place } from './item'
import { Items } from './Items'
import { isElsewhere } from './keys'
import { Menu, type Choice } from './Menu'
import { PickArea } from './PickArea'
import { Preview } from './Preview'
import { saveItems } from './save'
import { search } from './search'
import { ShortcutDialog } from './Shortcuts'
import { Sidebar } from './Sidebar'
import { StorageSummary } from './Storage'
import { removeMessages } from './telegram'
import { addUpload, isBusy, showUnfinished } from './transfers'
import { TransferPanel } from './TransferPanel'
import { listUnfinished, type Unfinished } from './unfinished'

type Sort = 'name' | 'date' | 'size'
type Open = { kind: 'new-folder' } | { kind: 'rename'; item: Item } | { kind: 'move'; items: Item[] } | { kind: 'orphans' } | { kind: 'leave' } | { kind: 'shortcuts' } | { kind: 'again'; files: Placed[] } | null

const compare: Record<Sort, (a: Item, b: Item) => number> = {
  name: sortByName,
  date: (a, b) => b.createdAt - a.createdAt,
  size: (a, b) => b.size - a.size,
}

const LIMIT = 100 // số mục tối đa khi tìm kiếm và trong các danh sách đặc biệt

function readPlace(): Place {
  const name = location.hash.slice(2)
  if (name === 'trash' || name === 'recent' || name === 'storage') return name
  return Number(location.hash.match(/^#\/folder\/(\d+)$/)?.[1] ?? 0)
}

// Nhớ lựa chọn của người dùng cho lần mở sau.
function useSaved<T extends string>(key: string, initial: T) {
  const [value, setValue] = useState(() => (localStorage.getItem(key) as T | null) ?? initial)
  useEffect(() => localStorage.setItem(key, value), [value])
  return [value, setValue] as const
}

// Xoá hẳn những gì nằm trong thùng rác quá 30 ngày: trên Telegram trước, trong sổ sau.
async function cleanTrash(): Promise<number> {
  const expired = await catalog.loadExpired(TRASH_DAYS)
  for (const { id, messageIds } of expired) {
    await removeMessages(messageIds)
    await catalog.forgetItem(id)
  }
  return expired.length
}

export function App() {
  const [all, setAll] = useState<Item[] | null>(null) // toàn bộ sổ, kể cả thùng rác
  const [place, setPlace] = useState<Place>(readPlace)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState(NO_FILTER)
  const [selected, setSelected] = useState(new Set<number>())
  const [cut, setCut] = useState<number[]>([]) // đã cắt, đang chờ dán
  const [menu, setMenu] = useState<{ x: number; y: number; items: Item[] } | null>(null) // items rỗng: bấm vào chỗ trống
  const [preview, setPreview] = useState<Item | null>(null)
  const [open, setOpen] = useState<Open>(null)
  const [message, setMessage] = useState<{ text: string; undo?: () => void } | null>(null)
  const [dropping, setDropping] = useState(false)
  const [layout, setLayout] = useSaved<'grid' | 'list'>('layout', 'grid')
  const [sort, setSort] = useSaved<Sort>('sort', 'name')
  const [filterBar, setFilterBar] = useSaved<'on' | 'off'>('filters', 'off')
  const [details, setDetails] = useSaved<'on' | 'off'>('details', 'off')
  const searchBox = useRef<HTMLInputElement>(null)
  const filePicker = useRef<HTMLInputElement>(null)
  const folderPicker = useRef<HTMLInputElement>(null)
  const latest = useRef(all) // sổ mới nhất, cho những việc kéo dài như gửi cả thư mục
  latest.current = all

  const fail = useCallback((error: unknown) => setMessage({ text: (error as Error).message }), [])

  // --- Sổ: đọc một lần khi mở, sau đó chỉ cập nhật mục vừa thay đổi ---

  const reload = useCallback(async () => {
    const items = await catalog.loadItems()
    setAll(items)
    return items
  }, [])

  const put = useCallback((item: Item) => {
    setAll((items) => [...(items ?? []).filter((i) => i.id !== item.id), item])
  }, [])

  useEffect(() => {
    const start = async () => {
      let items = await reload()
      if ((await cleanTrash()) > 0) items = await reload()
      await backUpIfOld(items)
    }
    start().catch(fail)
    listUnfinished().then(showUnfinished, () => {})

    // Quay lại tab sau hơn một phút thì đọc lại, phòng khi thiết bị khác vừa thay đổi.
    let left = Date.now()
    const back = () => {
      if (document.hidden) left = Date.now()
      else if (Date.now() - left > 60_000) reload().then(backUpIfOld).catch(fail)
    }
    document.addEventListener('visibilitychange', back)
    return () => document.removeEventListener('visibilitychange', back)
  }, [])

  // --- Đang ở thư mục nào: đọc từ địa chỉ trang, nên nút lùi của trình duyệt dùng được ---

  useEffect(() => {
    const change = () => {
      setPlace(readPlace())
      setQuery('')
      setFilter(NO_FILTER)
      setSelected(new Set())
    }
    addEventListener('hashchange', change)
    return () => removeEventListener('hashchange', change)
  }, [])

  // --- Danh sách đang hiện trên màn hình ---

  const placed = useMemo(() => placeItems(all ?? []), [all])
  const folders = useMemo(() => placed.filter((i) => i.kind === 'folder'), [placed])
  const searching = query.trim() !== ''
  const inTrash = place === 'trash' && !searching
  const filtering = isFiltering(filter) && !inTrash
  const special = place === 'recent' || place === 'storage' // danh sách gom file từ mọi thư mục
  const mixed = searching || special || filtering // các mục đang hiện nằm ở nhiều thư mục khác nhau

  // Từ thư mục ngoài cùng đến thư mục đang xem.
  const trail = useMemo(() => {
    const byId = new Map(folders.map((f) => [f.id, f]))
    const steps: Item[] = []
    for (let f = byId.get(Number(place)); f; f = byId.get(f.parentId)) steps.unshift(f)
    return steps
  }, [folders, place])

  const missing = all !== null && typeof place === 'number' && place !== 0 && trail.length === 0
  useEffect(() => {
    if (!missing) return
    location.hash = '#/'
    setMessage({ text: 'Thư mục này không còn trong kho' })
  }, [missing])

  // Đang tìm thì luôn hiện các loại có trong kết quả, để bấm một cái là lọc được.
  const showFilters = !inTrash && (filterBar === 'on' || searching)

  // Những mục hợp với ô tìm, ngày và dung lượng, chưa xét loại. Để đếm mỗi loại có bao nhiêu.
  const pool = useMemo(() => {
    if (inTrash || !(showFilters || filtering || special)) return []
    const { date, size } = filter
    const from = searching ? placed : typeof place === 'number' ? contents(placed, place) : placed.filter((i) => i.kind === 'file')
    const found = filterItems(from, { ...NO_FILTER, date, size })
    return searching ? search(found, query) : found // cái sát nhất ở trên đầu
  }, [placed, inTrash, showFilters, filtering, special, searching, query, filter.date, filter.size, place])

  const shown = useMemo(() => {
    if (!all) return null
    const ofKind = () => filterItems(pool, { ...NO_FILTER, kinds: filter.kinds })
    if (searching) return ofKind().slice(0, LIMIT)
    if (place === 'trash') return all.filter((i) => i.deletedAt !== null).sort((a, b) => b.deletedAt! - a.deletedAt!)
    if (place === 'recent' || place === 'storage') {
      return ofKind().toSorted(compare[place === 'recent' ? 'date' : 'size']).slice(0, LIMIT)
    }
    // Đang lọc thì tìm trong cả các thư mục con.
    const here = filtering ? ofKind() : placed.filter((i) => i.parentId === place)
    return here.toSorted((a, b) => (a.kind !== b.kind ? (a.kind === 'folder' ? -1 : 1) : compare[sort](a, b) || sortByName(a, b)))
  }, [all, placed, pool, searching, filtering, filter.kinds, place, sort])

  const picked = (shown ?? []).filter((i) => selected.has(i.id))
  const pickedSize = picked.reduce((sum, i) => sum + i.size, 0)
  const files = (shown ?? []).filter((i) => i.kind === 'file')
  const allPicked = picked.length > 0 && picked.length === shown?.length
  const selectAll = () => setSelected(new Set(shown?.map((i) => i.id)))

  // --- Các việc làm được ---

  function openItem(item: Item) {
    if (inTrash) return
    if (item.kind === 'file') return setPreview(item)
    goTo(item.id)
  }

  function goTo(folderId: number) {
    if (place !== folderId) location.hash = folderId === 0 ? '#/' : `#/folder/${folderId}`
    setQuery('')
    setFilter(NO_FILTER)
  }

  const download = (items: Item[]) => void saveItems(items, placed).catch(fail)

  function send(file: File, folderId: number) {
    addUpload(file, folderId, (item) => {
      put(item)
      if (item.name !== file.name.trim().normalize('NFC')) setMessage({ text: `Đã có tên đó, nên lưu thành "${item.name}"` })
    })
  }

  function sendFiles(list: File[]) {
    if (typeof place === 'number') for (const file of list) send(file, place)
  }

  // Gửi những gì vừa thả vào trang, hoặc cả một thư mục. File có vẻ đã gửi rồi thì hỏi trước.
  async function sendFound(found: Found[]) {
    if (typeof place !== 'number' || found.length === 0) return
    const files = await placeFound(found, place, () => latest.current ?? [], put)
    for (const { file, folderId } of files.filter((f) => !f.already)) send(file, folderId)
    const already = files.filter((f) => f.already)
    if (already.length > 0) setOpen({ kind: 'again', files: already })
  }

  // Gửi tiếp vào đúng thư mục cũ. Thư mục đó không còn thì vào thư mục ngoài cùng.
  function sendAgain(upload: Unfinished, file: File) {
    if (file.name !== upload.name || file.size !== upload.size) {
      return setMessage({ text: `File vừa chọn không phải "${upload.name}" đang gửi dở` })
    }
    send(file, folders.some((f) => f.id === upload.parentId) ? upload.parentId : 0)
  }

  // Làm vài mục cùng lúc. Có mục bị lỗi thì không bắt đầu thêm mục nào nữa.
  async function each(ids: number[], job: (id: number) => Promise<Item>) {
    const waiting = [...ids]
    const errors: unknown[] = []
    const worker = async () => {
      while (waiting.length > 0 && errors.length === 0) {
        await job(waiting.shift()!).then(put, (error) => errors.push(error))
      }
    }
    await Promise.all(Array.from({ length: 6 }, worker))
    setSelected(new Set())
    if (errors.length > 0) throw errors[0]
  }

  const count = (ids: number[]) => (ids.length === 1 ? '1 mục' : `${ids.length} mục`)

  async function moveTo(ids: number[], parentId: number) {
    await each(ids, (id) => catalog.moveItem(id, parentId, placed.find((i) => i.id === id)!.name))
    const name = folders.find((f) => f.id === parentId)?.name ?? 'Tất cả file'
    setMessage({ text: `Đã chuyển ${count(ids)} vào "${name}"` })
  }
  const dropTo = (ids: number[], parentId: number) => void moveTo(ids, parentId).catch(fail)

  function cutItems(items: Item[]) {
    setCut(items.map((i) => i.id))
    setMessage({ text: `Đã cắt ${count(items.map((i) => i.id))}, hãy mở thư mục cần tới rồi dán` })
  }

  async function paste() {
    if (typeof place !== 'number') return
    const ids = cut.filter((id) => placed.some((i) => i.id === id && i.parentId !== place))
    if (ids.length > 0) await moveTo(ids, place)
    setCut([]) // lỗi giữa chừng thì phần còn lại vẫn đang được cắt
  }

  async function restore(ids: number[]) {
    await each(ids, catalog.restoreItem)
    setMessage({ text: `Đã khôi phục ${count(ids)}` })
  }

  async function trash(ids: number[]) {
    await each(ids, catalog.trashItem)
    setMessage({ text: `Đã bỏ ${count(ids)} vào thùng rác`, undo: () => void restore(ids).catch(fail) })
  }

  // --- Phím tắt ---

  // Phím một chữ cái làm đúng việc của nút tương ứng. Nút đang ẩn thì phím không làm gì.
  const letters: Record<string, () => void> = {
    '?': () => setOpen({ kind: 'shortcuts' }),
    '/': () => searchBox.current?.select(),
    u: () => { if (canUpload) filePicker.current?.click() },
    n: () => { if (canUpload) setOpen({ kind: 'new-folder' }) },
    v: () => { if (!searching) setLayout(layout === 'grid' ? 'list' : 'grid') },
    l: () => toggleFilters(),
    i: () => setDetails(details === 'on' ? 'off' : 'on'),
    d: () => { if (!inTrash && picked.length > 0) download(picked) },
    m: () => { if (!inTrash && picked.length > 0) setOpen({ kind: 'move', items: picked }) },
    r: () => { if (inTrash && picked.length > 0) restore(picked.map((i) => i.id)).catch(fail) },
  }

  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return
      if ((event.ctrlKey || event.metaKey) && (event.key === 'f' || event.key === 'k')) {
        event.preventDefault()
        searchBox.current?.select()
        return
      }
      if (isElsewhere(event)) return
      if (event.ctrlKey || event.metaKey) {
        const key = event.key.toLowerCase()
        if (key === 'a') {
          event.preventDefault()
          selectAll()
        }
        if (key === 'x' && !inTrash && picked.length > 0) {
          event.preventDefault()
          cutItems(picked)
        }
        if (key === 'v' && canPaste) {
          event.preventDefault()
          paste().catch(fail)
        }
        if (key === 'z' && message?.undo) {
          event.preventDefault()
          setMessage(null) // bấm hai lần liền cũng chỉ hoàn tác một lần
          message.undo()
        }
        return
      }
      if (event.altKey || event.repeat) return
      const run = event.key === '?' || event.key === '/' || !event.shiftKey ? letters[event.key.toLowerCase()] : undefined
      if (run) {
        event.preventDefault() // không thì chữ vừa bấm rơi vào ô nhập của hộp thoại sắp mở
        return run()
      }
      if (event.key === 'Escape') {
        setSelected(new Set())
        setCut([])
      }
      if (inTrash || picked.length === 0) return
      if (event.key === 'Delete') trash(picked.map((i) => i.id)).catch(fail)
      if (event.key === 'F2' && picked.length === 1) setOpen({ kind: 'rename', item: picked[0]! })
    }
    addEventListener('keydown', press)
    return () => removeEventListener('keydown', press)
  })

  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => setMessage(null), 6000)
    return () => clearTimeout(timer)
  }, [message])

  const canUpload = typeof place === 'number' && !searching
  const canPaste = canUpload && cut.length > 0
  const names = { trash: 'Thùng rác', recent: 'Gần đây', storage: 'Dung lượng' }
  const title = searching ? 'Kết quả tìm kiếm' : typeof place === 'string' ? names[place] : trail.at(-1)?.name ?? 'Tất cả file'

  function toggleFilters() {
    if (inTrash) return
    setFilterBar(filterBar === 'on' ? 'off' : 'on')
    setFilter(NO_FILTER) // không để danh sách bị lọc mà không thấy bộ lọc đâu
  }

  function changeQuery(text: string) {
    setQuery(text)
    setSelected(new Set())
    if (text.trim() === '' && filterBar === 'off') setFilter(NO_FILTER) // thanh lọc sắp ẩn đi
  }

  function changeFilter(next: Filter) {
    setFilter(next)
    setSelected(new Set())
  }

  // Bấm chuột phải vào một mục đang chọn thì làm với cả nhóm, vào mục khác thì chỉ mục đó.
  function openMenu(item: Item, x: number, y: number) {
    const ids = selected.has(item.id) ? selected : new Set([item.id])
    setSelected(ids)
    setMenu({ x, y, items: (shown ?? []).filter((i) => ids.has(i.id)) })
  }

  function choices(items: Item[]): (Choice | null)[] {
    const ids = items.map((i) => i.id)
    const one = items.length === 1 ? items[0]! : null
    const showDetails: Choice = { label: 'Chi tiết', keys: 'I', run: () => setDetails('on') }
    if (items.length === 0) {
      return [
        ...(canPaste ? [{ label: `Dán ${count(cut)}`, keys: 'Ctrl+V', run: () => void paste().catch(fail) }, null] : []),
        ...(canUpload
          ? [
              { label: 'Thư mục mới', keys: 'N', run: () => setOpen({ kind: 'new-folder' }) },
              { label: 'Gửi file lên', keys: 'U', run: () => filePicker.current?.click() },
              { label: 'Gửi cả thư mục lên', run: () => folderPicker.current?.click() },
              null,
            ]
          : []),
        { label: 'Chọn tất cả', keys: 'Ctrl+A', run: selectAll },
        showDetails,
      ]
    }
    if (inTrash) return [{ label: 'Khôi phục', keys: 'R', run: () => void restore(ids).catch(fail) }, showDetails]
    return [
      ...(one ? [{ label: 'Mở', keys: 'Enter', run: () => openItem(one) }] : []),
      { label: 'Tải về', keys: 'D', run: () => download(items) },
      ...(one && mixed ? [{ label: 'Mở thư mục chứa', run: () => goTo(one.parentId) }] : []),
      null,
      ...(one ? [{ label: 'Đổi tên', keys: 'F2', run: () => setOpen({ kind: 'rename', item: one }) }] : []),
      { label: 'Cắt', keys: 'Ctrl+X', run: () => cutItems(items) },
      { label: 'Chuyển tới thư mục khác', keys: 'M', run: () => setOpen({ kind: 'move', items }) },
      showDetails,
      null,
      { label: 'Bỏ vào thùng rác', keys: 'Delete', run: () => void trash(ids).catch(fail) },
    ]
  }
  const parent = trail.length > 1 ? `#/folder/${trail.at(-2)!.id}` : '#/'

  return (
    <div
      className={details === 'on' ? 'app with-details' : 'app'}
      onDragOver={(e: DragEvent) => {
        if (!isFileDrag(e)) return
        e.preventDefault()
        setDropping(canUpload)
      }}
      onDragLeave={(e: DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as globalThis.Node | null)) setDropping(false) }}
      onDrop={(e: DragEvent) => {
        if (!isFileDrag(e)) return
        e.preventDefault()
        setDropping(false)
        if (canUpload) readDrop(e.dataTransfer.items).then(sendFound).catch(fail)
      }}
    >
      <Sidebar
        folders={folders}
        current={searching ? -1 : place}
        used={totalSize(all ?? [])}
        openIds={trail.map((t) => t.id)}
        onMove={dropTo}
        onShortcuts={() => setOpen({ kind: 'shortcuts' })}
        onLogout={() => setOpen({ kind: 'leave' })}
      />

      <main>
        <header className="toolbar">
          {trail.length > 0 && !searching && <a className="tool" href={parent} aria-label="Lên trên" title="Lên trên"><BackIcon /></a>}
          <h1>{title}</h1>

          <div className="tools">
            {inTrash && <button className="plain" onClick={() => setOpen({ kind: 'orphans' })}>Dọn đoạn rác</button>}
            {picked.length > 0 && inTrash && (
              <button className="tool" title="Khôi phục (R)" aria-label="Khôi phục" onClick={() => restore(picked.map((i) => i.id)).catch(fail)}><RestoreIcon /></button>
            )}
            {picked.length > 0 && !inTrash && (
              <>
                <button className="tool" title="Tải về (D)" aria-label="Tải về" onClick={() => download(picked)}><DownloadIcon /></button>
                {picked.length === 1 && (
                  <button className="tool" title="Đổi tên (F2)" aria-label="Đổi tên" onClick={() => setOpen({ kind: 'rename', item: picked[0]! })}><RenameIcon /></button>
                )}
                <button className="tool" title="Chuyển tới thư mục khác (M)" aria-label="Chuyển tới thư mục khác" onClick={() => setOpen({ kind: 'move', items: picked })}><MoveIcon /></button>
                <button className="tool" title="Bỏ vào thùng rác (Delete)" aria-label="Bỏ vào thùng rác" onClick={() => trash(picked.map((i) => i.id)).catch(fail)}><TrashIcon /></button>
                <span className="divider" />
              </>
            )}
            {canPaste && <button className="plain paste" title="Dán (Ctrl+V)" onClick={() => paste().catch(fail)}>Dán {count(cut)}</button>}
            {shown && shown.length > 0 && (
              <button
                className="plain select-all"
                title={allPicked ? 'Bỏ chọn tất cả (Esc)' : 'Chọn tất cả (Ctrl+A)'}
                aria-label={allPicked ? 'Bỏ chọn tất cả' : 'Chọn tất cả'}
                onClick={() => (allPicked ? setSelected(new Set()) : selectAll())}
              >
                <SelectAllIcon />
                <span>{allPicked ? 'Bỏ chọn' : 'Chọn tất cả'}</span>
              </button>
            )}
            {canUpload && (
              <>
                <button className="tool" title="Thư mục mới (N)" aria-label="Thư mục mới" onClick={() => setOpen({ kind: 'new-folder' })}><NewFolderIcon /></button>
                <button className="tool" title="Gửi file lên (U)" aria-label="Gửi file lên" onClick={() => filePicker.current?.click()}><UploadIcon /></button>
                <button className="tool" title="Gửi cả thư mục lên" aria-label="Gửi cả thư mục lên" onClick={() => folderPicker.current?.click()}><FolderUpIcon /></button>
                <input
                  ref={folderPicker}
                  type="file"
                  webkitdirectory=""
                  hidden
                  aria-label="Chọn thư mục"
                  onChange={(e) => {
                    sendFound(readPicked([...(e.target.files ?? [])])).catch(fail)
                    e.target.value = ''
                  }}
                />
                <input
                  ref={filePicker}
                  type="file"
                  multiple
                  hidden
                  onClick={(e) => pickFiles(e, sendFiles)}
                  onChange={(e) => {
                    sendFiles([...(e.target.files ?? [])])
                    e.target.value = ''
                  }}
                />
              </>
            )}
            {!inTrash && (
              <button className={filtering ? 'tool on' : 'tool'} title="Bộ lọc (L)" aria-label="Bộ lọc" aria-pressed={filterBar === 'on'} onClick={toggleFilters}><FilterIcon /></button>
            )}
            {(inTrash || !mixed) && (
              <button
                className="tool"
                title={layout === 'grid' ? 'Xem dạng danh sách (V)' : 'Xem dạng lưới (V)'}
                aria-label={layout === 'grid' ? 'Xem dạng danh sách' : 'Xem dạng lưới'}
                onClick={() => setLayout(layout === 'grid' ? 'list' : 'grid')}
              >
                {layout === 'grid' ? <ListIcon /> : <GridIcon />}
              </button>
            )}
            <button className="tool" title="Chi tiết (I)" aria-label="Chi tiết" aria-pressed={details === 'on'} onClick={() => setDetails(details === 'on' ? 'off' : 'on')}><InfoIcon /></button>
            {canUpload && (
              <select aria-label="Sắp xếp" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
                <option value="name">Theo tên</option>
                <option value="date">Mới nhất</option>
                <option value="size">Lớn nhất</option>
              </select>
            )}
          </div>

          <label className="search" title="Tìm trong kho (/)">
            <SearchIcon />
            <input
              ref={searchBox}
              type="search"
              aria-label="Tìm trong toàn bộ kho"
              placeholder="Tìm trong kho"
              value={query}
              onChange={(e) => changeQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') changeQuery('')
                if (e.key === 'Enter' && searching && shown?.[0]) openItem(shown[0])
              }}
            />
          </label>
        </header>

        {showFilters && <FilterBar filter={filter} items={pool} more={filterBar === 'on'} onChange={changeFilter} />}

        {trail.length > 1 && !searching && (
          <nav className="crumbs" aria-label="Đường dẫn">
            <a href="#/" {...dropProps(0, dropTo)}>Tất cả file</a>
            <i aria-hidden="true">›</i>
            {trail.slice(0, -1).map((t) => (
              <Fragment key={t.id}>
                <a href={`#/folder/${t.id}`} {...dropProps(t.id, dropTo)}>{t.name}</a>
                <i aria-hidden="true">›</i>
              </Fragment>
            ))}
            <span aria-current="page">{title}</span>
          </nav>
        )}

        <PickArea selected={selected} onSelect={setSelected} onMenu={(x, y) => { setSelected(new Set()); setMenu({ x, y, items: [] }) }}>
          {place === 'storage' && !searching && !filtering && all && (
            <StorageSummary all={all} placed={placed} onPick={(kind) => { setFilterBar('on'); changeFilter({ ...NO_FILTER, kinds: [kind] }) }} />
          )}
          {shown && shown.length > 0 && (
            <Items
              items={shown}
              showPath={mixed}
              layout={mixed && !inTrash ? 'list' : layout}
              selected={selected}
              cut={new Set(cut)}
              onSelect={setSelected}
              onOpen={openItem}
              onMove={inTrash ? undefined : dropTo}
              onMenu={openMenu}
            />
          )}
          {shown?.length === 0 && (
            <div className="empty">
              {searching ? (
                <p>Không tìm thấy "{query.trim()}"{filtering && ' với bộ lọc đang chọn'}</p>
              ) : filtering ? (
                <p>Không có mục nào khớp với bộ lọc.</p>
              ) : special ? (
                <p>Chưa có file nào trong kho.</p>
              ) : inTrash ? (
                <p>Thùng rác trống. Mục bỏ vào đây được giữ {TRASH_DAYS} ngày rồi tự xoá hẳn.</p>
              ) : (
                <>
                  <p>Chưa có gì ở đây. Kéo file hoặc cả thư mục vào trang này để gửi lên.</p>
                  <button className="primary" onClick={() => filePicker.current?.click()}>Chọn file</button>
                </>
              )}
            </div>
          )}
        </PickArea>

        <footer className="status">
          {shown === null
            ? 'Đang đọc sổ…'
            : picked.length > 0
              ? `Đã chọn ${count(picked.map((i) => i.id))}${pickedSize > 0 ? ', ' + formatSize(pickedSize) : ''}`
              : shown.length === LIMIT && searching ? `${LIMIT} kết quả sát nhất`
              : shown.length === LIMIT && special ? `${LIMIT} file ${place === 'recent' ? 'mới nhất' : 'lớn nhất'}`
              : `${shown.length} mục`}
        </footer>
      </main>

      {details === 'on' && (
        <Details
          picked={picked}
          all={all ?? []}
          title={title}
          folderId={canUpload ? place : null}
          onClose={() => setDetails('off')}
        />
      )}

      {menu && (
        <Menu
          x={menu.x}
          y={menu.y}
          label={menu.items.length === 0 ? title : menu.items.length === 1 ? menu.items[0]!.name : count(menu.items.map((i) => i.id))}
          choices={choices(menu.items)}
          onClose={() => setMenu(null)}
        />
      )}

      {dropping && <div className="dropzone"><p>Thả để gửi vào "{title}"</p></div>}

      <TransferPanel onPick={sendAgain} />

      <div className="toast" role="status">
        {message && (
          <p>
            {message.text}
            {message.undo && <button className="plain" title="Hoàn tác (Ctrl+Z)" onClick={message.undo}>Hoàn tác</button>}
          </p>
        )}
      </div>

      {preview && (
        <Preview
          files={files}
          item={preview}
          onChange={setPreview}
          onClose={() => setPreview(null)}
          onSave={(item) => download([item])}
          onThumb={put}
        />
      )}
      {open?.kind === 'new-folder' && typeof place === 'number' && (
        <NameDialog
          title="Thư mục mới"
          action="Tạo"
          initial=""
          onClose={() => setOpen(null)}
          onSubmit={async (name) => put(await catalog.createFolder(place, name))}
        />
      )}
      {open?.kind === 'rename' && (
        <NameDialog
          title="Đổi tên"
          action="Lưu"
          initial={open.item.name}
          onClose={() => setOpen(null)}
          onSubmit={async (name) => put(await catalog.moveItem(open.item.id, open.item.parentId, name))}
        />
      )}
      {open?.kind === 'move' && (
        <MoveDialog
          items={open.items}
          folders={folders}
          onClose={() => setOpen(null)}
          onSubmit={(folderId) => moveTo(open.items.map((i) => i.id), folderId)}
        />
      )}
      {open?.kind === 'again' && (
        <Modal
          title={`${open.files.length} file có vẻ đã gửi rồi`}
          action="Vẫn gửi"
          onSubmit={async () => { for (const { file, folderId } of open.files) send(file, folderId) }}
          onClose={() => setOpen(null)}
        >
          <p>
            Trong kho đã có file cùng thư mục, cùng tên và cùng dung lượng, nên các file này chưa được gửi. Các file khác vẫn đang gửi.
          </p>
          <p>Nếu bạn vừa sửa nội dung thì bấm "Vẫn gửi": bản mới được lưu với tên có thêm (1), bản cũ vẫn còn.</p>
        </Modal>
      )}
      {open?.kind === 'orphans' && (
        <OrphanDialog
          onDone={(n) => setMessage({ text: `Đã xoá ${n} đoạn rác` })}
          onClose={() => setOpen(null)}
        />
      )}
      {open?.kind === 'shortcuts' && <ShortcutDialog onClose={() => setOpen(null)} />}
      {open?.kind === 'leave' && (
        <Modal title="Đăng xuất khỏi thiết bị này?" action="Đăng xuất" onSubmit={leave} onClose={() => setOpen(null)}>
          <p>
            Lần sau bạn phải đăng nhập lại cả kho lẫn Telegram, và nhập lại mật khẩu mã hoá. File trong kho không bị ảnh hưởng.
            {isBusy() && ' Các file đang gửi hoặc tải sẽ bị dừng.'}
          </p>
        </Modal>
      )}
    </div>
  )
}
