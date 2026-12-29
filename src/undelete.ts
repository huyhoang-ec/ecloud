// Bring back something deleted or overwritten by mistake. Turn the drive off first, then run:
//   npm run undelete              list the 50 latest deletions
//   npm run undelete -- <number>  bring one back to where it was
import { existsSync } from 'node:fs'
import { openCatalog, type Catalog } from './catalog.ts'
import { keyOf, numbered, type Item } from './item.ts'
import { isMac } from './mac.ts'
import { speak, t } from './words.ts'

const SAME_TIME = 60 * 60_000 // Windows deletes a folder by deleting the files inside first

export function undelete(catalog: Catalog, id: number): number {
  const items = new Map(catalog.items().map((i) => [i.id, i]))
  const item = items.get(id)
  if (!item || item.deletedAt === null) throw new Error(t.notDeleted(id))
  let count = 0
  const put = (one: Item, parentId: number) => {
    const taken = new Set([...items.values()].filter((i) => i.parentId === parentId && i.deletedAt === null).map((i) => keyOf(i.name)))
    let name = one.name
    for (let copy = 1; taken.has(keyOf(name)); copy++) name = numbered(one.name, copy)
    items.set(one.id, catalog.place(one.id, parentId, name))
    count++
  }
  // If its parent folder is deleted too, put it in the top folder.
  let above = item.parentId
  while (above !== 0 && items.get(above)?.deletedAt === null) above = items.get(above)!.parentId
  put(item, above === 0 ? item.parentId : 0)

  // Bringing back a folder also brings back what was deleted along with it. For equal names, only the newest version.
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
  const { catalogFile, wantedLanguage, wantedLetter } = await import('./config.ts')
  const { letterFor } = await import('./letter.ts')
  const id = process.argv[2]
  const catalog = openCatalog(catalogFile)
  speak(wantedLanguage ?? catalog.get('language'))
  if (id && isMac) { // a change made on a Mac would never reach the store
    console.error(t.onlyOnWindows)
    process.exit(1)
  }
  if (id && existsSync(letterFor(catalog, wantedLetter) + '\\')) {
    console.error(t.closeFirst)
    process.exit(1)
  }
  if (id) console.log(t.broughtBack(undelete(catalog, Number(id))))
  else {
    const lost = catalog.items().filter((i) => i.deletedAt !== null).sort((a, b) => b.deletedAt! - a.deletedAt!)
    for (const i of lost.slice(0, 50)) {
      console.log(`${String(i.id).padStart(6)}  ${new Date(i.deletedAt!).toLocaleString(t.locale)}  ${i.kind === 'folder' ? t.folder : (i.size / 1e6).toFixed(1) + ' MB'}  ${i.name}`)
    }
    if (lost.length === 0) console.log(t.nothingDeleted)
  }
}
