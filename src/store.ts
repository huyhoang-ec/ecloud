// The folder tree in memory, and how files are read and written: a file is many parts, each part one Telegram message.
import { createHash } from 'node:crypto'
import type { Catalog, Part } from './catalog.ts'
import { unsealAt } from './crypto.ts'
import { clean, keyOf, numbered, type Item } from './item.ts'

const WINDOW = 1024 * 1024 // ask Telegram for 1 MB at a time
const AHEAD = 3 // fetch the next few chunks early
const KEEP = 16 // chunks kept in memory. Few, because rclone already has a cache on disk
const HEAD = 4096 // the smallest chunk Telegram gives, enough for the header of a part
const TRIES = 3
const PATIENCE = 60_000 // retry a chunk that takes too long
const PART_SIZE = 32 * 1024 * 1024 // small parts mean little to send again after a dropped connection

type Bytes = Uint8Array<ArrayBuffer>

export interface Remote {
  range(messageId: number): (offset: number, limit: number) => Promise<Uint8Array>
  send(data: Bytes): Promise<{ messageId: number; hash: string }> // encrypt and send one part
  stillThere(messageId: number): Promise<boolean>
}

// A request that cannot be done, with the status code for rclone.
export class Refused extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export interface Entry {
  name: string
  item: Item | null // null is the top folder
}
const ROOT: Entry = { name: '', item: null }
const isFolder = (entry: Entry) => entry.item?.kind !== 'file'

function timeLimit<T>(job: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Telegram is not responding')), PATIENCE)
  })
  return Promise.race([job, late]).finally(() => clearTimeout(timer))
}

export function openStore(catalog: Catalog, remote: Remote, onChange: () => void = () => {}) {
  // --- The tree: each folder is a table of names. Only the changed spot is touched, so a large store stays fast. ---
  const folders = new Map<number, Map<string, Entry>>()
  const inside = (id: number) => {
    let folder = folders.get(id)
    if (!folder) folders.set(id, (folder = new Map()))
    return folder
  }
  const link = (item: Item): Item => {
    const folder = inside(item.parentId)
    let name = item.name
    for (let copy = 1; folder.has(keyOf(name)); copy++) name = numbered(item.name, copy)
    folder.set(keyOf(name), { name, item })
    return item
  }
  const unlink = (entry: Entry | null) => {
    if (entry?.item) inside(entry.item.parentId).delete(keyOf(entry.name))
  }
  for (const item of catalog.items()) if (item.deletedAt === null) link(item)

  const find = (path: string[]): Entry | null => {
    let entry: Entry | undefined = ROOT
    for (const name of path) {
      if (!entry || !isFolder(entry)) return null
      entry = inside(entry.item?.id ?? 0).get(keyOf(name))
    }
    return entry ?? null
  }
  const parentOf = (path: string[]): number => {
    const parent = path.length > 0 ? find(path.slice(0, -1)) : null
    if (!parent || !isFolder(parent)) throw new Refused(409, 'parent folder not found')
    return parent.item?.id ?? 0
  }

  // --- Sending: each part goes out as soon as enough data has arrived ---
  const busy = new Set<number>() // parts that belong to another file and must not be shared
  const sendPart = async (data: Bytes, no: number, mine: number[]): Promise<Part> => {
    const digest = createHash('sha256').update(data).digest('hex')
    // If the last attempt was cut off, this part may already be on Telegram.
    for (const { messageId, hash } of catalog.sent(digest, data.length)) {
      if (busy.has(messageId)) continue
      busy.add(messageId)
      mine.push(messageId)
      if (await remote.stillThere(messageId)) return { no, messageId, size: data.length, hash }
      catalog.forgetSent(messageId)
    }
    const sent = await remote.send(data)
    busy.add(sent.messageId)
    mine.push(sent.messageId)
    catalog.addSent(digest, data.length, sent)
    return { no, ...sent, size: data.length }
  }
  const sendParts = async (body: AsyncIterable<Uint8Array>, size: number, mine: number[]): Promise<Part[]> => {
    const parts: Part[] = []
    let data = new Uint8Array(Math.min(PART_SIZE, size))
    let filled = 0
    let received = 0
    for await (const chunk of body) {
      if (received + chunk.length > size) throw new Refused(400, 'more data than announced')
      for (let at = 0; at < chunk.length; ) {
        const piece = chunk.subarray(at, at + data.length - filled)
        data.set(piece, filled)
        filled += piece.length
        at += piece.length
        received += piece.length
        if (filled < data.length) continue
        parts.push(await sendPart(data, parts.length + 1, mine))
        data = new Uint8Array(Math.min(PART_SIZE, size - received))
        filled = 0
      }
    }
    if (received !== size) throw new Refused(400, 'data is missing')
    return parts
  }

  // --- Reading: chunks just fetched from Telegram, still encrypted ---
  const windows = new Map<string, Promise<Uint8Array>>()
  const openPart = (part: Part, encrypted: boolean) => {
    const range = remote.range(part.messageId)
    const fetch = async (offset: number, limit: number) => {
      for (let attempt = 1; ; attempt++) {
        try {
          return await timeLimit(range(offset, limit))
        } catch (error) {
          if (attempt === TRIES) throw error
          await new Promise((done) => setTimeout(done, attempt * 1000))
        }
      }
    }
    const window = (index: number): Promise<Uint8Array> => {
      const key = `${part.messageId}/${index}`
      const data = windows.get(key) ?? fetch(index * WINDOW, WINDOW)
      windows.delete(key)
      windows.set(key, data) // move to the end: just used
      data.catch(() => {
        if (windows.get(key) === data) windows.delete(key)
      })
      for (const old of windows.keys()) {
        if (windows.size <= KEEP) break
        windows.delete(old)
      }
      return data
    }
    const raw = async (a: number, b: number): Promise<Bytes> => {
      // Reading mid-file also needs a few bytes from the start of the part. No need to pull 1 MB for those.
      if (b <= HEAD && !windows.has(`${part.messageId}/0`)) return new Uint8Array((await fetch(0, HEAD)).subarray(a, b))
      const first = Math.floor(a / WINDOW)
      const last = Math.floor((b - 1) / WINDOW)
      const out = new Uint8Array(b - a)
      const pieces = await Promise.all(Array.from({ length: last - first + 1 }, (_, i) => window(first + i)))
      for (const [i, piece] of pieces.entries()) {
        const at = (first + i) * WINDOW
        if (at + piece.length < Math.min(b, at + WINDOW)) throw new Error('data is missing')
        out.set(piece.subarray(Math.max(0, a - at), Math.max(0, b - at)), Math.max(0, at - a))
      }
      return out
    }
    return { read: encrypted ? unsealAt(raw, part.size) : raw, warm: (index: number) => void window(index).catch(() => {}) }
  }

  const files = new Map<number, ({ from: number; size: number } & ReturnType<typeof openPart>)[]>()
  const openFile = (item: Item) => {
    const known = files.get(item.id)
    if (known) return known
    let end = 0
    const list = catalog.parts(item.id)
      .map((part) => ({ from: (end += part.size) - part.size, size: part.size, ...openPart(part, item.encrypted) }))
    if (end !== item.size) throw new Error('The catalogue lacks some parts of this file')
    files.set(item.id, list)
    return list
  }

  const changed = <T,>(result: T): T => {
    onChange()
    return result
  }

  return {
    find,

    // Upper and lower case must match. Otherwise, renaming 'a.txt' to 'A.txt' makes rclone take 'A.txt' for another file and delete it.
    exact(path: string[]): Entry | null {
      const entry = find(path)
      return entry && clean(entry.name) === clean(path.at(-1) ?? '') ? entry : null
    },

    list: (entry: Entry): Entry[] => (isFolder(entry) ? [...inside(entry.item?.id ?? 0).values()] : []),

    // Create a file or replace its content. The catalogue does not change until everything has been sent.
    async put(path: string[], size: number, body: AsyncIterable<Uint8Array>): Promise<Item> {
      parentOf(path)
      const mine: number[] = []
      try {
        const parts = await sendParts(body, size, mine)
        const parentId = parentOf(path) // the folder may have moved while sending
        const old = find(path)
        if (old && isFolder(old)) throw new Refused(405, 'a folder with this name already exists')
        const item = catalog.addFile(parentId, clean(path.at(-1)!), size, parts, old?.item!.id)
        unlink(old)
        return changed(link(item))
      } finally {
        for (const id of mine) busy.delete(id)
      }
    },

    makeFolder(path: string[]): Item {
      const parentId = parentOf(path)
      if (find(path)) throw new Refused(405, 'this name already exists')
      return changed(link(catalog.addFolder(parentId, clean(path.at(-1)!))))
    },

    move(from: string[], to: string[], overwrite: boolean): Item {
      const entry = find(from)
      if (!entry?.item) throw new Refused(404, 'nothing to move at this path')
      const parentId = parentOf(to)
      for (let i = 1; i < to.length; i++) {
        if (find(to.slice(0, i))?.item?.id === entry.item.id) throw new Refused(409, 'cannot move a folder into itself')
      }
      const there = find(to)
      const old = there?.item?.id === entry.item.id ? null : there // changing only upper or lower case is not an overwrite
      if (old && !overwrite) throw new Refused(412, 'this name already exists')
      const item = catalog.place(entry.item.id, parentId, clean(to.at(-1)!), old?.item!.id)
      unlink(old)
      unlink(entry)
      return changed(link(item))
    },

    remove(path: string[]): Item {
      const entry = find(path)
      if (!entry?.item) throw new Refused(404, 'nothing to delete at this path')
      const item = catalog.trash(entry.item.id)
      unlink(entry)
      return changed(item)
    },

    // The bytes from `from` up to `to`. Asks Telegram only for the chunks that hold them.
    async *read(item: Item, from: number, to: number): AsyncGenerator<Bytes> {
      const parts = openFile(item)
      for (let at = from; at < to; ) {
        const part = parts.findLast((p) => p.from <= at)!
        const a = at - part.from
        const end = Math.min(part.size, to - part.from)
        const index = Math.floor(a / WINDOW)
        const b = Math.min(end, (index + 1) * WINDOW)
        const data = part.read(a, b)
        for (let i = index + 1; i <= index + AHEAD && i * WINDOW < end; i++) part.warm(i)
        yield await data
        at = part.from + b
      }
    },
  }
}

export type Store = ReturnType<typeof openStore>
