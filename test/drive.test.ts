// Đọc ghi file, và một ổ đĩa thật do rclone và WinFsp dựng lên. Chỉ Telegram là giả.
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { copyFile, mkdir, open as openFile, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { openCatalog } from '../src/catalog.ts'
import { useMaster } from '../src/crypto.ts'
import { prepare } from '../src/install.ts'
import type { Item } from '../src/item.ts'
import { mount } from '../src/mount.ts'
import { openSecrets } from '../src/secrets.ts'
import { parseRange, serve } from '../src/server.ts'
import { openStore } from '../src/store.ts'
import { newSecret, open, readCode, toCode } from '../src/vault.ts'
import { fakeTelegram } from './fakes.ts'

const MB = 1024 * 1024
const LETTER = 'X:'
const root = LETTER + '\\'
const temp = mkdtempSync(join(tmpdir(), 'ecloud-test-'))
const catalogs: ReturnType<typeof openCatalog>[] = []
after(() => {
  for (const catalog of catalogs) catalog.close() // còn mở thì Windows không cho xoá thư mục
  rmSync(temp, { recursive: true, force: true })
})
const sha = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))
useMaster(await open(newSecret()))

const bodyOf = (data: Uint8Array) => (async function* () {
  for (let at = 0; at < data.length; at += 65_536) yield data.subarray(at, at + 65_536)
})()

function setUp(name: string) {
  const { state, session } = fakeTelegram()
  const catalog = openCatalog(join(temp, name + '.db'))
  catalogs.push(catalog)
  const remote = session()
  const store = openStore(catalog, remote)
  const content = async (item: Item, from = 0, to = item.size) => {
    const out: Uint8Array[] = []
    for await (const piece of openStore(catalog, remote).read(item, from, to)) out.push(piece)
    return Buffer.concat(out)
  }
  const live = (file: string) => catalog.items().filter((i) => i.name === file && i.deletedAt === null)
  const gone = (file: string) => catalog.items().filter((i) => i.name === file && i.deletedAt !== null)
  return { state, catalog, remote, store, content, live, gone, put: (path: string[], data: Uint8Array) => store.put(path, data.length, bodyOf(data)) }
}

test('khoảng byte', () => {
  assert.deepEqual(parseRange('bytes=5-9', 100), [5, 10])
  assert.deepEqual(parseRange('bytes=90-', 100), [90, 100])
  assert.deepEqual(parseRange('bytes=-10', 100), [90, 100])
  assert.deepEqual(parseRange('bytes=5-999', 100), [5, 100])
  for (const bad of ['bytes=100-', 'bytes=9-5', 'bytes=-', 'x']) assert.equal(parseRange(bad, 100), null)
})

test('mã khôi phục viết ra rồi đọc lại đúng chìa, kể cả khi chép nhầm O và 0', () => {
  for (let i = 0; i < 200; i++) {
    const secret = newSecret()
    assert.deepEqual(readCode(toCode(secret).toLowerCase().replaceAll('0', 'o').replaceAll('-', ' ')), secret)
  }
  assert.equal(readCode('ngắn'), null)
})

test('ghi nhớ đăng nhập: đọc lại được, trong file không có chữ thường', async () => {
  const path = join(temp, 'secrets.bin')
  const first = openSecrets(path)
  await Promise.all([first.setItem('a', 'bí mật'), first.setItem('b', 'plain-text-value')])
  assert.equal(await openSecrets(path).getItem('a'), 'bí mật')
  assert.ok(!readFileSync(path).includes('plain-text-value'))
})

test('đọc khoảng bất kỳ, vắt qua hai đoạn, tự thử lại khi đứt mạng, và không kéo thừa', async () => {
  const { state, put, content } = setUp('read')
  const data = randomBytes(70 * MB + 12345)
  const item = await put(['phim.mp4'], data)
  const ranges = [[0, 1], [32 * MB - 5, 32 * MB + 5], [MB - 1, 5 * MB + 3], [data.length - 9, data.length]] as const
  for (const [from, to] of ranges) assert.ok((await content(item, from, to)).equals(data.subarray(from, to)), `${from}-${to}`)
  state.broken = 1
  assert.ok((await content(item, 50 * MB, 50 * MB + 10)).equals(data.subarray(50 * MB, 50 * MB + 10)))
  state.fetched = 0
  await content(item, 41 * MB, 41 * MB + 10)
  assert.ok(state.fetched <= MB + 4096, 'đọc 10 byte thì chỉ kéo một khúc')
})

test('ghi, ghi đè, đổi tên, chuyển chỗ, xoá', async () => {
  const { catalog, remote, store, put, content, live, gone } = setUp('write')
  const one = randomBytes(33 * MB)
  const first = await put(['thử.bin'], one)
  assert.equal(catalog.parts(first.id).length, 2)
  assert.equal(sha(await content(first)), sha(one))

  const second = await put(['THỬ.bin'], Buffer.from('mới')) // Windows coi là cùng một file
  assert.deepEqual([live('THỬ.bin')[0]!.id, gone('thử.bin')[0]!.id], [second.id, first.id])
  assert.equal(sha(await content(first)), sha(one), 'bản cũ vẫn còn trên Telegram')

  await assert.rejects(put(['không có', 'a.txt'], Buffer.from('a')), /thư mục chứa/)
  await assert.rejects(store.put(['ngắn.txt'], 5, bodyOf(Buffer.from('abc'))), /thiếu/)
  assert.equal(store.find(['ngắn.txt']), null)

  store.makeFolder(['A'])
  store.makeFolder(['A', 'B'])
  assert.throws(() => store.makeFolder(['a']), /trùng tên/)
  assert.throws(() => store.move(['A'], ['A', 'B', 'A'], true), /vào chính nó/)
  store.move(['THỬ.bin'], ['A', 'B', 'thử.bin'], false)
  assert.equal(store.exact(['A', 'B', 'THỬ.bin']), null)
  assert.ok(store.exact(['A', 'B', 'thử.bin']))
  store.remove(['A'])
  assert.deepEqual(store.list(store.find([])!), [])

  // Mở lại từ file sổ thì phải thấy đúng như trước khi tắt.
  await put(['còn lại.txt'], Buffer.from('x'))
  const names = (s: typeof store) => s.list(s.find([])!).map((e) => e.name)
  assert.deepEqual(names(openStore(catalog, remote)), names(store))
})

test('đứt giữa chừng: lần sau chỉ gửi phần còn thiếu, và hai file giống hệt không dùng chung đoạn', async () => {
  const { state, catalog, remote, put, content } = setUp('resume')
  const data = randomBytes(80 * MB)
  state.sendLimit = 2
  await assert.rejects(put(['dở.bin'], data), /đứt mạng/)
  state.sendLimit = Infinity
  const reopened = openStore(catalog, remote)
  const item = await reopened.put(['dở.bin'], data.length, bodyOf(data))
  assert.equal(state.sent, 3)
  assert.equal(sha(await content(item)), sha(data))
  const twin = await reopened.put(['song sinh.bin'], data.length, bodyOf(data))
  assert.equal(new Set([item, twin].flatMap((i) => catalog.parts(i.id).map((p) => p.messageId))).size, 6)
})

test('kho 20.000 file: mở sổ và thêm file vẫn nhanh', async () => {
  const { catalog, remote } = setUp('large')
  const folder = catalog.addFolder(0, 'nhiều')
  catalog.load({
    channelId: 1,
    nodes: [folder, ...Array.from({ length: 20_000 }, (_, i): Item => ({ ...folder, id: i + 2, parentId: folder.id, name: `file ${i}.jpg`, kind: 'file', size: 5 }))],
    parts: Array.from({ length: 20_000 }, (_, i) => ({ nodeId: i + 2, no: 1, messageId: i + 100, size: 5, hash: 'x'.repeat(64) })),
  })
  let at = performance.now()
  const store = openStore(catalog, remote)
  const opened = performance.now() - at
  at = performance.now()
  for (let i = 0; i < 100; i++) await store.put(['nhiều', `thêm ${i}.txt`], 0, bodyOf(new Uint8Array(0)))
  const added = (performance.now() - at) / 100
  console.log(`ĐO 20.000 file: mở sổ ${opened.toFixed(0)} ms, thêm một file ${added.toFixed(1)} ms`)
  assert.ok(opened < 1000 && added < 50)
})

test('cổng nội bộ: không có mã thì từ chối, không xoá được cả kho', async () => {
  const server = await serve(setUp('server').store, () => {})
  const headers = { authorization: 'Bearer ' + server.token }
  assert.equal((await fetch(server.url)).status, 401)
  assert.equal((await fetch(server.url, { headers: { authorization: 'Bearer sai' } })).status, 401)
  assert.equal((await fetch(server.url + '/x', { method: 'DELETE' })).status, 401)
  assert.equal((await fetch(server.url + '/', { method: 'DELETE', headers })).status, 403)
  assert.equal((await fetch(server.url + '/x', { method: 'DELETE', headers })).status, 404)
  server.close()
})

test('ổ đĩa thật qua WinFsp', { timeout: 400_000 }, async (t) => {
  if (process.platform !== 'win32' || existsSync(root)) return t.skip()
  const { state, catalog, remote, store: seed, put, content, live, gone } = setUp('drive')
  const big = randomBytes(70 * MB + 12345)
  const photo = randomBytes(300_000)
  const note = 'Xin chào, đây là ghi chú có dấu.\nDòng hai.\n'
  seed.makeFolder(['Tài liệu công việc'])
  await put(['phim lớn.mp4'], big)
  await put(['Tài liệu công việc', 'ghi chú & 100% #1 (mới).md'], Buffer.from(note))
  await put(['Tài liệu công việc', 'ảnh.jpg'], photo)

  const at = (...names: string[]) => join(root, ...names)
  const log = join(temp, 'rclone.log')
  const start = async () => {
    const server = await serve(openStore(catalog, remote), () => {})
    const drive = await mount({
      ...server, rclone: await prepare(async () => 'n'), letter: LETTER, name: 'ecloud-test', cacheDir: join(temp, 'cache'), cacheSize: '5G', cacheAge: '1h', logFile: log,
    })
    return async () => {
      await drive.stop()
      server.close()
      await wait(1000)
    }
  }
  const until = async (what: string, done: () => boolean, seconds = 60) => {
    for (let i = 0; !done(); i++) {
      if (i > seconds * 10) assert.fail('chờ quá lâu: ' + what + '\n' + readFileSync(log, 'utf8').slice(-1500))
      await wait(100)
    }
  }
  // Trả về số MB đã kéo từ Telegram để làm việc này.
  const measure = async (name: string, job: () => Promise<void>): Promise<number> => {
    const before = state.fetched
    const from = performance.now()
    await job()
    const ms = Math.round(performance.now() - from)
    await wait(1500) // chờ cả phần lấy trước
    const pulled = (state.fetched - before) / MB
    console.log(`ĐO ${name}: kéo về ${pulled.toFixed(2)} MB, ${ms} ms`)
    return pulled
  }

  const from = performance.now()
  let stop = await start()
  console.log(`ĐO hiện ổ: ${Math.round(performance.now() - from)} ms`)
  try {
    // --- Đọc ---
    assert.equal(await measure('xem danh sách', async () => {
      assert.deepEqual((await readdir(root)).sort(), ['Tài liệu công việc', 'phim lớn.mp4'].sort())
      assert.equal(statSync(at('phim lớn.mp4')).size, big.length)
    }), 0)
    await measure('đọc ghi chú', async () => assert.equal(await readFile(at('Tài liệu công việc', 'ghi chú & 100% #1 (mới).md'), 'utf8'), note))
    const pulled = await measure('đọc 1 KB giữa file 70 MB', async () => {
      const piece = Buffer.alloc(1000)
      const handle = await openFile(at('phim lớn.mp4'))
      await handle.read(piece, 0, 1000, 41 * MB + 77)
      await handle.close()
      assert.ok(piece.equals(big.subarray(41 * MB + 77, 41 * MB + 1077)))
    })
    assert.ok(pulled < 5, 'đọc một mẩu thì không được kéo cả file')
    await measure('đọc hết file 70 MB', async () => assert.equal(sha(await readFile(at('phim lớn.mp4'))), sha(big)))
    // Khúc giữa đã có sẵn nên lần trên rclone bỏ dở một kết nối, và kết nối đó còn lấy thêm đúng một bước: 1 MB và 3 MB kế tiếp.
    const again = async () => assert.equal(sha(await readFile(at('phim lớn.mp4'))), sha(big))
    assert.ok((await measure('đọc lại lần hai', again)) <= 4)
    assert.equal(await measure('đọc lại lần ba', again), 0)

    // --- Tạo và sửa ---
    await mkdir(at('Dự án mới', 'cảnh 1'), { recursive: true })
    const doc = at('Dự án mới', 'ghi chú.txt')
    const text = async () => (await content(live('ghi chú.txt')[0]!)).toString()
    await writeFile(doc, 'bản một')
    assert.equal(await readFile(doc, 'utf8'), 'bản một') // thấy ngay, chưa cần gửi xong
    await until('gửi bản một', () => live('ghi chú.txt').length === 1)
    await writeFile(doc, 'bản hai')
    await until('gửi bản hai', () => gone('ghi chú.txt').length === 1)
    assert.equal(await text(), 'bản hai')
    // Cách nhiều phần mềm lưu file: ghi ra file tạm rồi đổi tên đè lên file cũ.
    await writeFile(at('Dự án mới', 'tạm.tmp'), 'bản ba')
    await rename(at('Dự án mới', 'tạm.tmp'), doc)
    await until('lưu kiểu file tạm', () => gone('ghi chú.txt').length === 2 && live('ghi chú.txt').length === 1)
    assert.equal(await text(), 'bản ba')
    assert.equal(await readFile(doc, 'utf8'), 'bản ba')

    const clip = randomBytes(70 * MB + 5)
    const source = join(temp, 'clip.mp4')
    await writeFile(source, clip)
    await copyFile(source, at('Dự án mới', 'cảnh 1', 'clip.mp4'))
    await until('gửi video', () => live('clip.mp4').length === 1)
    assert.equal(sha(await content(live('clip.mp4')[0]!)), sha(clip))
    await writeFile(at('rỗng.txt'), '')
    await until('gửi file rỗng', () => live('rỗng.txt').length === 1)

    // --- Đổi tên và xoá ---
    await rename(at('Dự án mới', 'cảnh 1'), at('Cảnh Một'))
    assert.equal(sha(await readFile(at('Cảnh Một', 'clip.mp4'))), sha(clip))
    const id = live('clip.mp4')[0]!.id
    await rename(at('Cảnh Một', 'clip.mp4'), at('Cảnh Một', 'Clip.mp4')) // chỉ đổi hoa thường
    assert.deepEqual(live('Clip.mp4').map((i) => i.id), [id])
    await rm(at('Cảnh Một'), { recursive: true })
    assert.ok(!existsSync(at('Cảnh Một')))
    assert.equal(sha(await content(gone('Clip.mp4')[0]!)), sha(clip), 'xoá rồi thì dữ liệu trên Telegram vẫn còn')

    // Mất mạng khi ghi đè: bản cũ phải còn trong sổ, có mạng lại thì bản mới tự lên.
    const good = live('ghi chú.txt')[0]!.id
    state.sendLimit = 0
    await writeFile(doc, 'bản bốn, lúc mất mạng')
    await wait(12_000)
    assert.deepEqual(live('ghi chú.txt').map((i) => i.id), [good])
    assert.equal(await readFile(doc, 'utf8'), 'bản bốn, lúc mất mạng')
    state.sendLimit = Infinity
    await until('gửi lại khi có mạng', () => live('ghi chú.txt')[0]?.id !== good, 120)

    // Tắt ổ khi mới gửi được một đoạn: mở lại thì file phải tự lên đủ.
    state.sent = 0
    state.sendLimit = 1
    await copyFile(source, at('gửi dở.mp4'))
    await until('gửi đoạn đầu', () => state.sent === 1)
    await stop()
    assert.equal(live('gửi dở.mp4').length, 0)
    state.sendLimit = Infinity
    stop = await start()
    await until('gửi tiếp sau khi mở lại', () => live('gửi dở.mp4').length === 1, 120)
    assert.equal(readdirSync(join(temp, 'cache', 'vfs')).length, 1, 'mở lại phải dùng đúng vùng tạm cũ')
    assert.equal(state.sent, 3, 'đoạn đã gửi không phải gửi lại')
    assert.equal(sha(await content(live('gửi dở.mp4')[0]!)), sha(clip))
  } finally {
    state.sendLimit = Infinity
    await stop()
  }
  assert.ok(!existsSync(root), 'tắt rồi thì ổ phải biến mất')
})
