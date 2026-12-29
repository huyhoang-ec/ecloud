// The catalogue: folders, files, and which message holds each part of a file. It lives in one SQLite file on this PC
// and backup.ts copies it to Telegram. Nothing is ever really removed: deleting and overwriting only mark the old version.
import { DatabaseSync } from 'node:sqlite'
import type { Item } from './item.ts'

export interface Part {
  no: number
  messageId: number
  size: number
  hash: string // SHA-256 of what is stored on Telegram
}

// A part already on Telegram whose file is not in the catalogue yet.
export interface Sent {
  messageId: number
  hash: string
}

export interface Snapshot {
  nodes: Item[]
  parts: (Part & { nodeId: number })[]
  channelId: number
}

const SCHEMA = `
  pragma journal_mode = wal;
  pragma synchronous = full;
  create table if not exists nodes (
    id integer primary key, parentId integer not null, name text not null, kind text not null, size integer not null,
    encrypted integer not null, createdAt integer not null, deletedAt integer
  );
  create table if not exists parts (
    nodeId integer not null, no integer not null, messageId integer not null unique, size integer not null, hash text not null,
    primary key (nodeId, no)
  ) without rowid;
  create table if not exists sent (
    messageId integer primary key, digest text not null, size integer not null, hash text not null, at integer not null
  );
  create index if not exists sent_digest on sent (digest);
  create table if not exists meta (key text primary key, value text not null) without rowid;
`

const toItem = (row: Record<string, unknown>) => ({ ...row, encrypted: Boolean(row.encrypted) }) as Item

export function openCatalog(file: string) {
  const db = new DatabaseSync(file)
  db.exec(SCHEMA)
  const sql = {
    nodes: db.prepare('select * from nodes order by id'),
    node: db.prepare('select * from nodes where id = ?'),
    addNode: db.prepare('insert into nodes (parentId, name, kind, size, encrypted, createdAt) values (?, ?, ?, ?, 1, ?)'),
    loadNode: db.prepare('insert into nodes values (?, ?, ?, ?, ?, ?, ?, ?)'),
    place: db.prepare('update nodes set parentId = ?, name = ?, deletedAt = null where id = ?'),
    trash: db.prepare('update nodes set deletedAt = ? where id = ?'),
    parts: db.prepare('select no, messageId, size, hash from parts where nodeId = ? order by no'),
    allParts: db.prepare('select * from parts order by nodeId, no'),
    addPart: db.prepare('insert into parts (nodeId, no, messageId, size, hash) values (?, ?, ?, ?, ?)'),
    sent: db.prepare('select messageId, hash from sent where digest = ? and size = ?'),
    addSent: db.prepare('insert or replace into sent values (?, ?, ?, ?, ?)'),
    forgetSent: db.prepare('delete from sent where messageId = ?'),
    get: db.prepare('select value from meta where key = ?'),
    set: db.prepare('insert or replace into meta values (?, ?)'),
  }
  const get = (key: string) => (sql.get.get(key) as { value: string } | undefined)?.value ?? null
  const set = (key: string, value: string | number) => void sql.set.run(key, String(value))
  const revision = () => Number(get('revision') ?? 0)

  // Write everything or nothing.
  const atomic = <T,>(job: () => T): T => {
    db.exec('begin immediate')
    try {
      const result = job()
      db.exec('commit')
      return result
    } catch (error) {
      db.exec('rollback')
      throw error
    }
  }
  const change = (job: () => number): Item => atomic(() => {
    const id = job()
    set('revision', revision() + 1)
    return toItem(sql.node.get(id) as Record<string, unknown>)
  })
  const drop = (id: number | undefined) => {
    if (id !== undefined) sql.trash.run(Date.now(), id)
  }

  return {
    get,
    set,
    revision,
    items: (): Item[] => (sql.nodes.all() as Record<string, unknown>[]).map(toItem),
    parts: (id: number): Part[] => (sql.parts.all(id) as unknown as Part[]).map((p) => ({ ...p })),

    addFolder: (parentId: number, name: string) =>
      change(() => Number(sql.addNode.run(parentId, name, 'folder', 0, Date.now()).lastInsertRowid)),

    // replaced: the old file that has to make way, if any.
    addFile: (parentId: number, name: string, size: number, parts: Part[], replaced?: number) => change(() => {
      drop(replaced)
      const id = Number(sql.addNode.run(parentId, name, 'file', size, Date.now()).lastInsertRowid)
      for (const p of parts) {
        sql.addPart.run(id, p.no, p.messageId, p.size, p.hash)
        sql.forgetSent.run(p.messageId)
      }
      return id
    }),

    // Move, rename, or bring back something deleted.
    place: (id: number, parentId: number, name: string, replaced?: number) => change(() => {
      drop(replaced)
      sql.place.run(parentId, name, id)
      return id
    }),

    trash: (id: number) => change(() => {
      drop(id)
      return id
    }),

    sent: (digest: string, size: number) => sql.sent.all(digest, size) as unknown as Sent[],
    addSent: (digest: string, size: number, { messageId, hash }: Sent) => void sql.addSent.run(messageId, digest, size, hash, Date.now()),
    forgetSent: (messageId: number) => void sql.forgetSent.run(messageId),

    snapshot: (): Snapshot => ({
      nodes: (sql.nodes.all() as Record<string, unknown>[]).map(toItem),
      parts: sql.allParts.all() as unknown as Snapshot['parts'],
      channelId: Number(get('channel')),
    }),

    // Replace the whole catalogue with a backup.
    load: ({ nodes, parts, channelId }: Snapshot) => atomic(() => {
      db.exec('delete from nodes; delete from parts; delete from sent')
      for (const n of nodes) sql.loadNode.run(n.id, n.parentId, n.name, n.kind, n.size, n.encrypted ? 1 : 0, n.createdAt, n.deletedAt)
      for (const p of parts) sql.addPart.run(p.nodeId, p.no, p.messageId, p.size, p.hash)
      set('channel', channelId)
      set('revision', revision() + 1)
      set('saved', revision())
    }),

    close: () => db.close(),
  }
}

export type Catalog = ReturnType<typeof openCatalog>
