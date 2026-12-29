// Thử với kho giả: Telegram và Supabase được thay bằng bộ nhớ, còn mã hoá, rclone và WinFsp là thật.
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { copyFile, mkdir, open as openFile, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { Part } from '../../app/src/catalog'
import { seal, sealedSize, useMaster } from '../../app/src/crypto'
import type { Item } from '../../app/src/item'
import { lock, newSecret, open, unlock, unlockSecret } from '../../app/src/vault'
import { mount } from '../src/mount'
import { openSecrets } from '../src/secrets'
import { parseRange, serve } from '../src/server'
import { buildTree, openStore, type Backend } from '../src/store'

const MB = 1024 * 1024
const LETTER = 'X:'
const DAY1 = Date.UTC(2026, 0, 2)
const temp = mkdtempSync(join(tmpdir(), 'ecloud-test-'))
after(() => rmSync(temp, { recursive: true, force: true }))
const sha = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

const secret = newSecret()
useMaster(await open(secret))

const items: Item[] = []
const parts = new Map<number, Part[]>()
const telegram = new Map<number, Uint8Array>()
let fetched = 0 // số byte đã kéo từ "Telegram"
let broken = 0 // số lần đọc sắp tới sẽ lỗi
let sent = 0 // số đoạn đã gửi
let sendLimit = Infinity // gửi được chừng này đoạn thì đứt mạng
let refuseAdd = 0 // số lần ghi sổ sắp tới sẽ lỗi

function add(kind: Item['kind'], name: string, parentId: number, size = 0, encrypted = false, createdAt = DAY1): Item {
  const item: Item = { id: items.length + 1, parentId, name, kind, size, thumb: null, createdAt, encrypted, deletedAt: null }
  items.push(item)
  return item
}

async function file(name: string, data: Uint8Array, parentId = 0, { part = 32 * MB, encrypted = true, createdAt = DAY1 } = {}) {
  const list: Part[] = []
  for (let at = 0; at < data.length; at += part) {
    const plain = data.subarray(at, at + part)
    let stored = plain
    if (encrypted) {
      const out: Uint8Array[] = []
      for await (const piece of seal((async function* () { yield plain })(), plain.length)) out.push(piece)
      stored = Buffer.concat(out)
      assert.equal(stored.length, sealedSize(plain.length))
    }
    telegram.set(telegram.size + 1, stored)
    list.push({ no: list.length, messageId: telegram.size, size: plain.length, hash: '' })
  }
  const item = add('file', name, parentId, data.length, encrypted, createdAt)
  parts.set(item.id, list)
  return item
}

const docs = add('folder', 'Tài liệu công việc', 0).id
const big = randomBytes(70 * MB + 12345)
const photo = randomBytes(300_000)
const old = randomBytes(3 * MB + 7)
const note = Buffer.from('Xin chào, đây là ghi chú có dấu.\nDòng hai.\n')
const bigItem = await file('phim lớn.mp4', big)
await file('ghi chú & 100% #1 (mới).md', note, docs)
const photoItem = await file('ảnh.jpg', photo, docs)
await file('trước khi mã hoá.bin', old, docs, { encrypted: false, part: MB + 1000 })
await file('rỗng.txt', new Uint8Array(0), docs)
await file('Trùng.txt', Buffer.from('một'), docs)
await file('trùng.txt', Buffer.from('hai'), docs)
const trashed = add('folder', 'Đã xoá', 0)
await file('không được thấy.txt', note, trashed.id)
trashed.deletedAt = Date.now()

const change = (id: number, part: Partial<Item>): Item => {
  const item = items.find((i) => i.id === id)!
  const next = { ...item, ...part }
  // Như chỉ mục one_name_per_folder của sổ thật.
  const clash = items.some((i) => i.id !== id && i.deletedAt === null && next.deletedAt === null && i.parentId === next.parentId && i.name === next.name)
  if (clash) throw new Error('trùng tên')
  return structuredClone(Object.assign(item, part))
}
const insert = (kind: Item['kind'], name: string, parentId: number, size: number): Item => {
  if (items.some((i) => i.deletedAt === null && i.parentId === parentId && i.name === name)) throw new Error('trùng tên')
  return structuredClone(add(kind, name, parentId, size, kind === 'file', Date.now()))
}
const poolFile = join(temp, 'unfinished.json')
const backend: Backend = {
  items: async () => structuredClone(items),
  parts: async (item) => parts.get(item.id)!,
  range: (id) => async (offset, limit) => {
    if (broken > 0) {
      broken--
      throw new Error('đứt mạng')
    }
    const data = telegram.get(id)!.subarray(offset, offset + limit)
    fetched += data.length
    return data
  },
  async send(data) {
    if (sent >= sendLimit) throw new Error('đứt mạng')
    sent++
    const out: Uint8Array[] = []
    for await (const piece of seal((async function* () { yield data })(), data.length)) out.push(piece)
    const messageId = telegram.size + 1
    telegram.set(messageId, Buffer.concat(out))
    return { messageId, hash: '' }
  },
  usable: async (id) => telegram.has(id) && !(await backend.findByMessage(id)),
  async findByMessage(id) {
    const found = [...parts].find(([, list]) => list.some((p) => p.messageId === id))
    return found ? items.find((i) => i.id === found[0])! : null
  },
  async addFile(parentId, name, size, _, list) {
    if (refuseAdd > 0) {
      refuseAdd--
      throw new Error('sổ không trả lời')
    }
    assert.equal(list.reduce((sum, p) => sum + p.size, 0), size)
    const item = insert('file', name, parentId, size)
    parts.set(item.id, list)
    return item
  },
  async addEmptyFile(parentId, name) {
    const item = insert('file', name, parentId, 0)
    parts.set(item.id, [])
    return item
  },
  createFolder: async (parentId, name) => insert('folder', name, parentId, 0),
  moveItem: async (id, parentId, name) => change(id, { parentId, name }),
  trashItem: async (id) => change(id, { deletedAt: Date.now() }),
  restoreItem: async (id) => change(id, { deletedAt: null }),
}
const store = openStore(backend, poolFile, { maxAge: 500 })

const bodyOf = (data: Uint8Array) => (async function* () {
  for (let at = 0; at < data.length; at += 65_536) yield data.subarray(at, at + 65_536)
})()
const content = async (item: Item) => {
  const out: Uint8Array[] = []
  for await (const piece of store.read(item, 0, item.size)) out.push(piece)
  return Buffer.concat(out)
}
const live = (name: string) => items.filter((i) => i.name === name && i.deletedAt === null)
const inTrash = (name: string) => items.filter((i) => i.name === name && i.deletedAt !== null)

test('cây thư mục: bỏ thùng rác, tên chỉ khác hoa thường thì đánh số', () => {
  const root = buildTree(items)
  assert.deepEqual([...root.children!.values()].map((e) => e.name), ['Tài liệu công việc', 'phim lớn.mp4'])
  const names = [...root.children!.get('tài liệu công việc')!.children!.values()].map((e) => e.name)
  assert.ok(names.includes('Trùng.txt') && names.includes('trùng (1).txt'))
})

test('khoảng byte', () => {
  assert.deepEqual(parseRange('bytes=5-9', 100), [5, 10])
  assert.deepEqual(parseRange('bytes=90-', 100), [90, 100])
  assert.deepEqual(parseRange('bytes=-10', 100), [90, 100])
  assert.deepEqual(parseRange('bytes=5-999', 100), [5, 100])
  for (const bad of ['bytes=100-', 'bytes=9-5', 'bytes=-', 'x']) assert.equal(parseRange(bad, 100), null)
})

test('đọc khoảng bất kỳ, kể cả vắt qua hai đoạn, và tự thử lại khi đứt mạng', async () => {
  const read = async (from: number, to: number) => {
    const out: Uint8Array[] = []
    for await (const piece of store.read(bigItem, from, to)) out.push(piece)
    return Buffer.concat(out)
  }
  const ranges = [[0, 1], [32 * MB - 5, 32 * MB + 5], [MB - 1, 5 * MB + 3], [big.length - 9, big.length]] as const
  for (const [from, to] of ranges) assert.ok((await read(from, to)).equals(big.subarray(from, to)), `${from}-${to}`)
  broken = 1
  assert.ok((await read(50 * MB, 50 * MB + 10)).equals(big.subarray(50 * MB, 50 * MB + 10)))
  assert.equal(broken, 0)
})

test('mật khẩu mã hoá: đưa ra đúng chìa, sai thì null, trang web vẫn mở được', async () => {
  const vault = await lock(secret, 'mật khẩu thử')
  assert.deepEqual(await unlockSecret(vault, 'mật khẩu thử'), secret)
  assert.equal(await unlockSecret(vault, 'sai'), null)
  assert.ok(await unlock(vault, 'mật khẩu thử'))
  assert.equal(await unlock(vault, 'sai'), null)
})

test('ghi nhớ đăng nhập: đọc lại được, trong file không có chữ thường', async () => {
  const path = join(temp, 'secrets.bin')
  const first = openSecrets(path)
  await Promise.all([first.setItem('a', 'bí mật'), first.setItem('b', 'plain-text-value')])
  assert.equal(await openSecrets(path).getItem('a'), 'bí mật')
  assert.ok(!readFileSync(path).includes('plain-text-value'))
  await first.removeItem('a')
  assert.equal(await openSecrets(path).getItem('a'), null)
})

test('cổng nội bộ: không có mã thì từ chối, không xoá được cả kho', async () => {
  const server = await serve(store, () => {})
  const headers = { authorization: 'Bearer ' + server.token }
  assert.equal((await fetch(server.url)).status, 401)
  assert.equal((await fetch(server.url, { headers: { authorization: 'Bearer sai' } })).status, 401)
  assert.equal((await fetch(server.url + '/x', { method: 'DELETE' })).status, 401)
  assert.equal((await fetch(server.url + '/', { method: 'DELETE', headers })).status, 403) // không xoá được cả kho
  assert.equal((await fetch(server.url + '/không có', { method: 'DELETE', headers })).status, 404)
  server.close()
})

test('ghi file: nhiều đoạn, ghi đè đưa bản cũ vào thùng rác, sổ lỗi thì bản cũ còn nguyên', async () => {
  const one = randomBytes(33 * MB)
  const two = randomBytes(1000)
  const first = await store.put(['thử ghi.bin'], one.length, bodyOf(one))
  assert.equal(parts.get(first.id)!.length, 2)
  assert.equal(sha(await content(first)), sha(one))

  refuseAdd = 1
  await assert.rejects(store.put(['thử ghi.bin'], two.length, bodyOf(two)))
  assert.deepEqual(live('thử ghi.bin').map((i) => i.id), [first.id])

  const second = await store.put(['THỬ GHI.bin'], two.length, bodyOf(two))
  assert.deepEqual(live('THỬ GHI.bin').map((i) => i.id), [second.id])
  assert.equal(live('thử ghi.bin').length, 0)
  assert.deepEqual(inTrash('thử ghi.bin').map((i) => i.id), [first.id])
  await assert.rejects(store.put(['không có', 'a.txt'], 1, bodyOf(Buffer.from('a'))), /thư mục chứa/)
  await assert.rejects(store.put(['ngắn.txt'], 5, bodyOf(Buffer.from('abc'))), /thiếu/)
  assert.equal(live('ngắn.txt').length, 0)
})

test('đứt giữa chừng: lần sau chỉ gửi phần còn thiếu, kể cả sau khi mở lại', async () => {
  const data = randomBytes(80 * MB)
  sent = 0
  sendLimit = 2
  await assert.rejects(store.put(['dở.bin'], data.length, bodyOf(data)), /đứt mạng/)
  sendLimit = Infinity
  const reopened = openStore(backend, poolFile, { maxAge: 500 })
  const item = await reopened.put(['dở.bin'], data.length, bodyOf(data))
  assert.equal(sent, 3)
  assert.equal(sha(await content(item)), sha(data))
  // Hai file giống hệt nhau không được dùng chung đoạn: xoá file này sẽ mất file kia.
  const twin = await reopened.put(['song sinh.bin'], data.length, bodyOf(data))
  const ids = [item, twin].flatMap((i) => parts.get(i.id)!.map((p) => p.messageId))
  assert.equal(new Set(ids).size, 6)
  for (const name of ['dở.bin', 'song sinh.bin', 'THỬ GHI.bin']) for (const i of live(name)) i.deletedAt = Date.now()
})

test('ổ đĩa thật', { timeout: 180_000 }, async (t) => {
  const root = LETTER + '\\'
  if (process.platform !== 'win32' || existsSync(root)) return t.skip()
  const errors: string[] = []
  const server = await serve(store, (message) => errors.push(message))
  const drive = await mount({
    ...server, letter: LETTER, name: 'ecloud-test', cacheDir: join(temp, 'cache'), cacheSize: '5G', cacheAge: '1h', logFile: join(temp, 'rclone.log'),
  })
  // Trả về số MB đã kéo từ Telegram để làm việc này.
  const measure = async (name: string, job: () => Promise<void>): Promise<number> => {
    const before = fetched
    const at = performance.now()
    await job()
    const ms = Math.round(performance.now() - at)
    await wait(1500) // chờ cả phần lấy trước
    const pulled = (fetched - before) / MB
    console.log(`ĐO ${name}: kéo về ${pulled.toFixed(2)} MB, ${ms} ms`)
    return pulled
  }
  const inDocs = (name: string) => join(root, 'Tài liệu công việc', name)
  const film = join(root, 'phim lớn.mp4')
  try {
    assert.equal(await measure('xem danh sách', async () => {
      assert.deepEqual((await readdir(root)).sort(), ['Tài liệu công việc', 'phim lớn.mp4'].sort())
      assert.equal((await readdir(inDocs(''))).length, 6)
      assert.equal(statSync(film).size, big.length)
      assert.equal(statSync(film).mtime.getTime(), DAY1)
    }), 0)
    await measure('đọc ghi chú', async () => {
      assert.equal(await readFile(inDocs('ghi chú & 100% #1 (mới).md'), 'utf8'), note.toString())
    })
    const pulled = await measure('đọc 1 KB giữa file 70 MB', async () => {
      const middle = 41 * MB + 77
      const piece = Buffer.alloc(1000)
      const handle = await openFile(film)
      await handle.read(piece, 0, 1000, middle)
      await handle.close()
      assert.ok(piece.equals(big.subarray(middle, middle + 1000)))
    })
    assert.ok(pulled < 8, 'đọc một mẩu thì không được kéo cả file')
    await measure('đọc hết file 70 MB', async () => assert.equal(sha(await readFile(film)), sha(big)))
    assert.equal(await measure('đọc lại lần hai', async () => assert.equal(sha(await readFile(film)), sha(big))), 0)
    assert.equal(sha(await readFile(inDocs('trước khi mã hoá.bin'))), sha(old))
    assert.equal((await readFile(inDocs('rỗng.txt'))).length, 0)


    // Thay bằng bản khác cùng tên, cùng dung lượng: phải đọc ra bản mới, không phải bản trong vùng tạm.
    const newer = randomBytes(photo.length)
    photoItem.deletedAt = Date.now()
    await file('ảnh.jpg', newer, docs, { createdAt: Date.UTC(2026, 5, 5) })
    await wait(32_000)
    assert.equal(sha(await readFile(inDocs('ảnh.jpg'))), sha(newer))
    assert.deepEqual(errors, [])
  } finally {
    await drive.stop()
    server.close()
  }
  await wait(1000)
  assert.ok(!existsSync(root), 'tắt rồi thì ổ phải biến mất')
})

test('ổ đĩa thật: tạo, sửa, đổi tên, xoá, và tắt ổ khi đang gửi', { timeout: 400_000 }, async (t) => {
  const root = LETTER + '\\'
  if (process.platform !== 'win32' || existsSync(root)) return t.skip()
  const at = (...names: string[]) => join(root, ...names)
  const start = async () => {
    const server = await serve(openStore(backend, poolFile, { maxAge: 500 }), () => {})
    const drive = await mount({
      ...server, letter: LETTER, name: 'ecloud-test', cacheDir: join(temp, 'cache2'), cacheSize: '5G', cacheAge: '1h', logFile: join(temp, 'rclone2.log'),
    })
    return async () => {
      await drive.stop()
      server.close()
      await wait(1000)
    }
  }
  const until = async (what: string, done: () => boolean, seconds = 60) => {
    for (let i = 0; !done(); i++) {
      if (i > seconds * 5) assert.fail('chờ quá lâu: ' + what + '\n' + readFileSync(join(temp, 'rclone2.log'), 'utf8').slice(-1500))
      await wait(200)
    }
  }
  let stop = await start()
  try {
    await mkdir(at('Dự án mới', 'cảnh 1'), { recursive: true })
    assert.equal(live('Dự án mới').length, 1)

    await writeFile(at('Dự án mới', 'ghi chú.txt'), 'bản một')
    assert.equal(await readFile(at('Dự án mới', 'ghi chú.txt'), 'utf8'), 'bản một') // thấy ngay, chưa cần gửi xong
    await until('gửi ghi chú', () => live('ghi chú.txt').length === 1)
    await writeFile(at('Dự án mới', 'ghi chú.txt'), 'bản hai dài hơn')
    await until('gửi bản hai', () => live('ghi chú.txt')[0]?.size === Buffer.byteLength('bản hai dài hơn'))
    assert.equal((await content(live('ghi chú.txt')[0]!)).toString(), 'bản hai dài hơn')
    assert.equal(inTrash('ghi chú.txt').length, 1)

    // Cách nhiều phần mềm lưu file: ghi ra file tạm rồi đổi tên đè lên file cũ.
    await writeFile(at('Dự án mới', 'tạm.tmp'), 'bản ba')
    await rename(at('Dự án mới', 'tạm.tmp'), at('Dự án mới', 'ghi chú.txt'))
    await until('lưu kiểu file tạm', () => live('ghi chú.txt')[0]?.size === Buffer.byteLength('bản ba'))
    assert.equal(await readFile(at('Dự án mới', 'ghi chú.txt'), 'utf8'), 'bản ba')

    const clip = randomBytes(70 * MB + 5)
    const source = join(temp, 'clip.mp4')
    await writeFile(source, clip)
    await copyFile(source, at('Dự án mới', 'cảnh 1', 'clip.mp4'))
    await until('gửi video', () => live('clip.mp4').length === 1)
    assert.equal(sha(await content(live('clip.mp4')[0]!)), sha(clip))

    await writeFile(at('rỗng mới.txt'), '')
    await until('gửi file rỗng', () => live('rỗng mới.txt').length === 1)

    await rename(at('Dự án mới', 'cảnh 1'), at('Cảnh Một'))
    assert.equal(live('Cảnh Một')[0]!.parentId, 0)
    assert.equal(sha(await readFile(at('Cảnh Một', 'clip.mp4'))), sha(clip))
    // Chỉ đổi hoa thường.
    const before = live('clip.mp4')[0]!.id
    await rename(at('Cảnh Một', 'clip.mp4'), at('Cảnh Một', 'Clip.mp4'))
    assert.deepEqual(live('Clip.mp4').map((i) => i.id), [before])
    await rename(at('Cảnh Một', 'Clip.mp4'), at('Cảnh Một', 'clip.mp4'))
    assert.equal(live('clip.mp4').length, 1)

    const clipId = before
    await rm(at('Cảnh Một', 'clip.mp4'))
    assert.ok(!existsSync(at('Cảnh Một', 'clip.mp4')))
    assert.ok(items.find((i) => i.id === clipId)!.deletedAt !== null, 'xoá là vào thùng rác')
    assert.ok(parts.has(clipId) && telegram.has(parts.get(clipId)![0]!.messageId), 'dữ liệu trên Telegram vẫn còn')
    await rm(at('Cảnh Một'), { recursive: true })
    assert.equal(live('Cảnh Một').length, 0)

    // Mất mạng khi ghi đè: bản cũ phải còn trong sổ, có mạng lại thì bản mới tự lên.
    const good = live('ghi chú.txt')[0]!.id
    sent = 0
    sendLimit = 0
    await writeFile(at('Dự án mới', 'ghi chú.txt'), 'bản bốn, lúc mất mạng')
    await wait(12_000)
    assert.deepEqual(live('ghi chú.txt').map((i) => i.id), [good])
    assert.equal(await readFile(at('Dự án mới', 'ghi chú.txt'), 'utf8'), 'bản bốn, lúc mất mạng')
    sendLimit = Infinity
    await until('gửi lại khi có mạng', () => live('ghi chú.txt')[0]?.id !== good && live('ghi chú.txt').length === 1, 120)

    // Tắt ổ khi mới gửi được một đoạn: mở lại thì file phải tự lên đủ.
    sent = 0
    sendLimit = 1
    await copyFile(source, at('gửi dở.mp4'))
    await until('gửi đoạn đầu', () => sent === 1)
    await stop()
    assert.equal(live('gửi dở.mp4').length, 0)
    sendLimit = Infinity
    stop = await start()
    await until('gửi tiếp sau khi mở lại', () => live('gửi dở.mp4').length === 1, 120)
    assert.equal(readdirSync(join(temp, 'cache2', 'vfs')).length, 1, 'mở lại phải dùng đúng vùng tạm cũ')
    assert.equal(sent, 3, 'đoạn đã gửi không phải gửi lại')
    assert.equal(sha(await content(live('gửi dở.mp4')[0]!)), sha(clip))
    console.log('LOG', readFileSync(join(temp, 'rclone2.log'), 'utf8').split('\n').filter((l) => /ERROR|NOTICE/.test(l)).map((l) => l.slice(20, 190)).slice(0, 25).join('\n'))
  } finally {
    sendLimit = Infinity
    await stop()
  }
})
