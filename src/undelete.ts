// Lấy lại thứ đã lỡ xoá hoặc ghi đè. Tắt ổ trước, rồi chạy:
//   npm run undelete              xem 50 thứ bị xoá gần nhất
//   npm run undelete -- <số>      lấy lại một thứ, về đúng chỗ cũ
import { existsSync } from 'node:fs'
import { openCatalog, type Catalog } from './catalog.ts'
import { keyOf, numbered, type Item } from './item.ts'

const SAME_TIME = 60 * 60_000 // Windows xoá thư mục bằng cách xoá từng file bên trong trước

export function undelete(catalog: Catalog, id: number): number {
  const items = new Map(catalog.items().map((i) => [i.id, i]))
  const item = items.get(id)
  if (!item || item.deletedAt === null) throw new Error('Không có thứ nào đã xoá mang số ' + id)
  let count = 0
  const put = (one: Item, parentId: number) => {
    const taken = new Set([...items.values()].filter((i) => i.parentId === parentId && i.deletedAt === null).map((i) => keyOf(i.name)))
    let name = one.name
    for (let copy = 1; taken.has(keyOf(name)); copy++) name = numbered(one.name, copy)
    items.set(one.id, catalog.place(one.id, parentId, name))
    count++
  }
  // Thư mục chứa nó cũng đã xoá thì đưa ra ngoài cùng.
  let above = item.parentId
  while (above !== 0 && items.get(above)?.deletedAt === null) above = items.get(above)!.parentId
  put(item, above === 0 ? item.parentId : 0)

  // Lấy lại thư mục thì lấy cả những thứ bị xoá cùng lúc với nó. Trùng tên thì chỉ lấy bản mới nhất.
  const fill = (folder: Item) => {
    const lost = [...items.values()]
      .filter((i) => i.parentId === folder.id && i.deletedAt !== null && i.deletedAt <= folder.deletedAt! && i.deletedAt > folder.deletedAt! - SAME_TIME)
      .sort((a, b) => b.deletedAt! - a.deletedAt! || b.id - a.id)
    const seen = new Set([...items.values()].filter((i) => i.parentId === folder.id && i.deletedAt === null).map((i) => keyOf(i.name)))
    for (const one of lost) {
      if (seen.has(keyOf(one.name))) continue
      seen.add(keyOf(one.name))
      put(one, folder.id)
      if (one.kind === 'folder') fill(one)
    }
  }
  if (item.kind === 'folder') fill(item)
  return count
}

if (import.meta.main) {
  const { catalogFile, wantedLetter } = await import('./config.ts')
  const { letterFor } = await import('./letter.ts')
  const id = process.argv[2]
  const catalog = openCatalog(catalogFile)
  if (id && existsSync(letterFor(catalog, wantedLetter) + '\\')) {
    console.error('Hãy đóng cửa sổ ecloud trước')
    process.exit(1)
  }
  if (id) console.log(`Đã lấy lại ${undelete(catalog, Number(id))} mục. Mở ecloud để xem.`)
  else {
    const lost = catalog.items().filter((i) => i.deletedAt !== null).sort((a, b) => b.deletedAt! - a.deletedAt!)
    for (const i of lost.slice(0, 50)) {
      console.log(`${String(i.id).padStart(6)}  ${new Date(i.deletedAt!).toLocaleString('vi-VN')}  ${i.kind === 'folder' ? '[thư mục]' : (i.size / 1e6).toFixed(1) + ' MB'}  ${i.name}`)
    }
    if (lost.length === 0) console.log('Chưa có gì bị xoá.')
  }
}
