import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { backUpIfOld } from './backup'
import * as catalog from './catalog'
import { Details } from './Details'
import { Modal, MoveDialog, NameDialog, OrphanDialog } from './Dialogs'
import { dropProps, isFileDrag } from './drag'
import { FilterBar, filterItems, isFiltering, NO_FILTER, type Filter } from './Filter'
import { placeFound, readDrop, readPicked, type Found, type Placed } from './folders'
import { leave } from './Gate'
import { pickFiles } from './handles'
import { GridIcon, ListIcon, MoreIcon } from './icons'
import { contents, countFiles, formatCount, formatSize, placeItems, sortByName, totalSize, TRASH_DAYS, type Item, type Place } from './item'
import { Items } from './Items'
import { isElsewhere } from './keys'
import { Menu, type Choice } from './Menu'
import { PickArea } from './PickArea'
import { Preview } from './Preview'
import { saveItems } from './save'
import { search } from './search'
import { SearchBar } from './SearchBar'
import { ShortcutDialog } from './Shortcuts'
import { BackupStatus, Sidebar } from './Sidebar'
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
  const [menu, setMenu] = useState<{ x: number; y: number; items: Item[]; more?: boolean } | null>(null) // items rỗng: bấm vào chỗ trống, more: nút ba chấm
  const [sheet, setSheet] = useState(false) // điện thoại: đang mở trang thư mục
  const [preview, setPreview] = useState<Item | null>(null)
  const [open, setOpen] = useState<Open>(null)
  const [message, setMessage] = useState<{ text: string; undo?: () => void } | null>(null)
  const [dropping, setDropping] = useState(false)
  const [layout, setLayout] = useSaved<'grid' | 'list'>('layout', 'grid')
  const [sort, setSort] = useSaved<Sort>('order', 'date')
  const [advanced, setAdvanced] = useState(false) // đang mở bảng tìm nâng cao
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
      setSheet(false)
    }
    addEventListener('hashchange', change)
    return () => removeEventListener('hashchange', change)
  }, [])

  // --- Danh sách đang hiện trên màn hình ---

  const placed = useMemo(() => placeItems(all ?? []), [all])
  const folders = useMemo(() => placed.filter((i) => i.kind === 'folder'), [placed])
  const counts = useMemo(() => countFiles(all ?? []), [all])
  const searching = query.trim() !== '' || filter.folder !== null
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


  // Những mục hợp với ô tìm, ngày và dung lượng, chưa xét loại. Để đếm mỗi loại có bao nhiêu.
  const pool = useMemo(() => {
    if (inTrash) return []
    const { date, size } = filter
    const from = searching ? contents(placed, filter.folder ?? 0) : typeof place === 'number' ? contents(placed, place) : placed.filter((i) => i.kind === 'file')
    const found = filterItems(from, { ...NO_FILTER, date, size })
    if (query.trim() !== '') return search(found, query) // cái sát nhất ở trên đầu
    return searching ? found.toSorted(compare.date) : found
  }, [placed, inTrash, searching, query, filter.date, filter.size, filter.folder, place])

  const matching = useMemo(() => filterItems(pool, { ...NO_FILTER, kinds: filter.kinds }), [pool, filter.kinds])

  const shown = useMemo(() => {
    if (!all) return null
    if (searching) return matching.slice(0, LIMIT)
    if (place === 'trash') return all.filter((i) => i.deletedAt !== null).sort((a, b) => b.deletedAt! - a.deletedAt!)
    if (place === 'recent' || place === 'storage') {
      return matching.toSorted(compare[place === 'recent' ? 'date' : 'size']).slice(0, LIMIT)
    }
    // Đang lọc thì tìm trong cả các thư mục con.
    const here = filtering ? matching : placed.filter((i) => i.parentId === place)
    // Thư mục luôn đứng trước và xếp theo tên, để lần nào cũng ở đúng chỗ cũ.
    return here.toSorted((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1
      return a.kind === 'folder' ? sortByName(a, b) : compare[sort](a, b) || sortByName(a, b)
    })
  }, [all, placed, matching, searching, filtering, place, sort])

  const picked = (shown ?? []).filter((i) => selected.has(i.id))
  const pickedSize = picked.reduce((sum, i) => sum + i.size, 0)
  const pickedName = picked.every((i) => i.kind === 'file') ? 'file' : picked.every((i) => i.kind === 'folder') ? 'thư mục' : 'mục'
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

  // Đang tìm, hoặc đang ở Gần đây hay Dung lượng, thì không thấy ngay file mới, nên nói rõ nó vào đâu.
  function sendFiles(list: File[]) {
    const to = typeof place === 'number' ? place : 0
    for (const file of list) send(file, to)
    if (!canUpload && list.length > 0) setMessage({ text: `Đang gửi vào "${trail.at(-1)?.name ?? 'Tất cả file'}"` })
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
    u: () => { if (!inTrash) filePicker.current?.click() },
    n: () => { if (canUpload) setOpen({ kind: 'new-folder' }) },
    v: () => { if (!searching) setLayout(layout === 'grid' ? 'list' : 'grid') },
    l: () => { if (!inTrash) setAdvanced(!advanced) },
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

  function changeQuery(text: string) {
    setQuery(text)
    setSelected(new Set())
    // Loại đã chọn là cho lần tìm vừa rồi. Còn đang tìm nâng cao thì giữ các điều kiện, để gõ từ khác.
    if (text.trim() === '' && isFiltering(filter) && !isFiltering({ ...filter, kinds: [] })) setFilter(NO_FILTER)
  }

  function clearSearch() {
    setQuery('')
    changeFilter(NO_FILTER)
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
      // Màn hình cảm ứng không có Ctrl hay rê chuột. Mở menu là mục đã được chọn, đóng menu thì các ô tick hiện ra.
      ...(one && matchMedia('(pointer: coarse)').matches ? [{ label: 'Chọn', run: () => {} }] : []),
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

  // Nút ba chấm trên cùng: như bấm chuột phải vào chỗ trống, thêm những việc chung của trang.
  const moreChoices = (): (Choice | null)[] => [
    ...choices([]),
    ...(inTrash || !mixed
      ? [{ label: layout === 'grid' ? 'Xem dạng danh sách' : 'Xem dạng lưới', keys: 'V', run: () => setLayout(layout === 'grid' ? 'list' : 'grid') }]
      : []),
    ...(inTrash ? [] : [{ label: 'Tìm nâng cao', keys: 'L', run: () => setAdvanced(true) }]),
    null,
    { label: 'Phím tắt', keys: '?', run: () => setOpen({ kind: 'shortcuts' }) },
    { label: 'Đăng xuất', run: () => setOpen({ kind: 'leave' }) },
  ]

  const uploadButton = (
    <button className="primary upload" title="Gửi file lên (U)" onClick={() => filePicker.current?.click()}>Gửi lên</button>
  )

  return (
    <div
      className={['app', details === 'on' && 'with-details', sheet && 'sheet'].filter(Boolean).join(' ')}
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
        counts={counts}
        used={totalSize(all ?? [])}
        trashed={(all ?? []).filter((i) => i.deletedAt !== null).length}
        openIds={trail.map((t) => t.id)}
        onMove={dropTo}
        onGo={() => { setSheet(false); clearSearch() }}
      />
      <div className="foot">
        <TransferPanel onPick={sendAgain} />
        <BackupStatus />
      </div>

      <main>
        <header className="toolbar">
          <SearchBar
            box={searchBox}
            query={query}
            placeholder={all ? `Tìm trong ${formatCount(counts.get(0) ?? 0)} file` : 'Tìm trong kho'}
            filter={filter}
            folders={folders}
            scope={filter.folder ?? (searching || typeof place !== 'number' ? 0 : place)}
            found={searching || filtering ? matching.length : null}
            open={advanced}
            advanced={!inTrash}
            onOpen={setAdvanced}
            onQuery={changeQuery}
            onFilter={changeFilter}
            onClear={clearSearch}
            onEnter={() => { if (searching && shown?.[0]) openItem(shown[0]) }}
          />
          {(inTrash || !mixed) && (
            <button
              className="tool layout"
              title={layout === 'grid' ? 'Xem dạng danh sách (V)' : 'Xem dạng lưới (V)'}
              aria-label={layout === 'grid' ? 'Xem dạng danh sách' : 'Xem dạng lưới'}
              onClick={() => setLayout(layout === 'grid' ? 'list' : 'grid')}
            >
              {layout === 'grid' ? <ListIcon /> : <GridIcon />}
            </button>
          )}
          <button
            className="tool"
            title="Thao tác khác"
            aria-label="Thao tác khác"
            onClick={(e) => {
              const { right, bottom } = e.currentTarget.getBoundingClientRect()
              setMenu({ x: right - 270, y: bottom + 4, items: [], more: true })
            }}
          >
            <MoreIcon />
          </button>
          {!inTrash && uploadButton}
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
        </header>

        {/* Chọn file thì hàng lệnh nằm đè lên hàng lọc, nên danh sách bên dưới không bị xô xuống giữa hai lần bấm. */}
        <div className="bar">
          <div className="flow" inert={picked.length > 0}>
            {inTrash ? (
              <p className="caption">Mục bỏ vào đây được giữ {TRASH_DAYS} ngày rồi tự xoá hẳn.</p>
            ) : (
              <FilterBar filter={filter} items={pool} folderName={folders.find((f) => f.id === filter.folder)?.name ?? ''} onChange={changeFilter} />
            )}
            {inTrash && <button className="text end" onClick={() => setOpen({ kind: 'orphans' })}>Dọn đoạn rác</button>}
            {canPaste && <button className="text paste" title="Dán (Ctrl+V)" onClick={() => paste().catch(fail)}>Dán {count(cut)}</button>}
            {canUpload && (
              <select className="end" aria-label="Sắp xếp" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
                <option value="date">Mới nhất</option>
                <option value="name">Theo tên</option>
                <option value="size">Lớn nhất</option>
              </select>
            )}
            {searching && <span className="end">{query.trim() === '' ? 'Mới nhất' : 'Sát nhất'}</span>}
          </div>
          {picked.length > 0 && (
            <div className="commands" role="toolbar" aria-label="Với mục đang chọn">
              <strong>{formatCount(picked.length)} {pickedName} đã chọn</strong>
              {inTrash ? (
                <button title="Khôi phục (R)" onClick={() => restore(picked.map((i) => i.id)).catch(fail)}>Khôi phục</button>
              ) : (
                <>
                  <button title="Tải về (D)" onClick={() => download(picked)}>Tải về</button>
                  {picked.length === 1 && <button title="Đổi tên (F2)" onClick={() => setOpen({ kind: 'rename', item: picked[0]! })}>Đổi tên</button>}
                  <button title="Chuyển tới thư mục khác (M)" aria-label="Chuyển tới thư mục khác" onClick={() => setOpen({ kind: 'move', items: picked })}>Chuyển</button>
                  <button title="Bỏ vào thùng rác (Delete)" onClick={() => trash(picked.map((i) => i.id)).catch(fail)}>Bỏ vào thùng rác</button>
                </>
              )}
              <span className="end">
                {!allPicked && <button title="Chọn tất cả (Ctrl+A)" onClick={selectAll}>Chọn tất cả</button>}
                <button title="Bỏ chọn (Esc)" onClick={() => setSelected(new Set())}>Bỏ chọn</button>
              </span>
            </div>
          )}
        </div>

        <div className={place === 0 || searching ? 'place quiet' : 'place'}>
          {trail.length > 0 && !searching && (
            <nav className="crumbs" aria-label="Đường dẫn">
              <a href="#/" {...dropProps(0, dropTo)}>Tất cả file</a>
              {trail.slice(0, -1).map((t) => <a key={t.id} href={`#/folder/${t.id}`} {...dropProps(t.id, dropTo)}>{t.name}</a>)}
            </nav>
          )}
          <h1>{title}</h1>
        </div>

        <PickArea key={searching ? 'search' : place} selected={selected} onSelect={setSelected} onMenu={(x, y) => { setSelected(new Set()); setMenu({ x, y, items: [] }) }}>
          {place === 'storage' && !searching && !filtering && all && (
            <StorageSummary all={all} placed={placed} onPick={(kind) => changeFilter({ ...NO_FILTER, kinds: [kind] })} />
          )}
          {shown && shown.length > 0 && (
            <Items
              items={shown}
              showPath={mixed}
              query={searching ? query : ''}
              counts={counts}
              days={sort === 'date' && !mixed && !inTrash}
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
              {query.trim() !== '' ? (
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

        <footer className={shown === null || (shown.length === LIMIT && mixed) ? 'status' : 'status quiet'} role="status">
          {shown === null
            ? 'Đang đọc sổ…'
            : picked.length > 0
              ? `Đã chọn ${count(picked.map((i) => i.id))}${pickedSize > 0 ? ', ' + formatSize(pickedSize) : ''}`
              : shown.length === LIMIT && searching ? `${LIMIT} kết quả ${query.trim() === '' ? 'mới' : 'sát'} nhất`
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
          choices={menu.more ? moreChoices() : choices(menu.items)}
          onClose={() => setMenu(null)}
        />
      )}

      {dropping && <div className="dropzone"><p>Thả để gửi vào "{title}"</p></div>}

      <nav className="tabs" aria-label="Điều hướng">
        <a href="#/" aria-current={!sheet && !searching && place === 0 ? 'page' : undefined} onClick={() => { setSheet(false); goTo(0) }}><span>Tất cả</span></a>
        <button aria-pressed={sheet} onClick={() => setSheet(!sheet)}><span>Thư mục</span></button>
        <a href="#/recent" aria-current={!sheet && !searching && place === 'recent' ? 'page' : undefined} onClick={() => { setSheet(false); changeQuery('') }}><span>Gần đây</span></a>
        {uploadButton}
      </nav>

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
