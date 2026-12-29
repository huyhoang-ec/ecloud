// Reading and writing files, and a real drive made by rclone and WinFsp. Only Telegram is fake.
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
  for (const catalog of catalogs) catalog.close() // Windows will not delete the folder while they are open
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

test('byte ranges', () => {
  assert.deepEqual(parseRange('bytes=5-9', 100), [5, 10])
  assert.deepEqual(parseRange('bytes=90-', 100), [90, 100])
  assert.deepEqual(parseRange('bytes=-10', 100), [90, 100])
  assert.deepEqual(parseRange('bytes=5-999', 100), [5, 100])
  for (const bad of ['bytes=100-', 'bytes=9-5', 'bytes=-', 'x']) assert.equal(parseRange(bad, 100), null)
})

test('a recovery code reads back to the same key, even with O and 0 mixed up', () => {
  for (let i = 0; i < 200; i++) {
    const secret = newSecret()
    assert.deepEqual(readCode(toCode(secret).toLowerCase().replaceAll('0', 'o').replaceAll('-', ' ')), secret)
  }
  assert.equal(readCode('short'), null)
})

test('saved sign-in: reads back, and the file holds no plain text', async () => {
  const path = join(temp, 'secrets.bin')
  const first = openSecrets(path)
  await Promise.all([first.setItem('a', 'secret é'), first.setItem('b', 'plain-text-value')])
  assert.equal(await openSecrets(path).getItem('a'), 'secret é')
  assert.ok(!readFileSync(path).includes('plain-text-value'))
})

test('read any range, across two parts, retry when the connection drops, and fetch nothing extra', async () => {
  const { state, put, content } = setUp('read')
  const data = randomBytes(70 * MB + 12345)
  const item = await put(['movie.mp4'], data)
  const ranges = [[0, 1], [32 * MB - 5, 32 * MB + 5], [MB - 1, 5 * MB + 3], [data.length - 9, data.length]] as const
  for (const [from, to] of ranges) assert.ok((await content(item, from, to)).equals(data.subarray(from, to)), `${from}-${to}`)
  state.broken = 1
  assert.ok((await content(item, 50 * MB, 50 * MB + 10)).equals(data.subarray(50 * MB, 50 * MB + 10)))
  state.fetched = 0
  await content(item, 41 * MB, 41 * MB + 10)
  assert.ok(state.fetched <= MB + 4096, 'reading 10 bytes should fetch one chunk only')
})

test('write, overwrite, rename, move, delete', async () => {
  const { catalog, remote, store, put, content, live, gone } = setUp('write')
  const one = randomBytes(33 * MB)
  const first = await put(['été.bin'], one)
  assert.equal(catalog.parts(first.id).length, 2)
  assert.equal(sha(await content(first)), sha(one))

  const second = await put(['ÉTÉ.bin'], Buffer.from('new')) // the same file to Windows
  assert.deepEqual([live('ÉTÉ.bin')[0]!.id, gone('été.bin')[0]!.id], [second.id, first.id])
  assert.equal(sha(await content(first)), sha(one), 'the old version is still on Telegram')

  await assert.rejects(put(['missing', 'a.txt'], Buffer.from('a')), /parent folder/)
  await assert.rejects(store.put(['short.txt'], 5, bodyOf(Buffer.from('abc'))), /missing/)
  assert.equal(store.find(['short.txt']), null)

  store.makeFolder(['A'])
  store.makeFolder(['A', 'B'])
  assert.throws(() => store.makeFolder(['a']), /already exists/)
  assert.throws(() => store.move(['A'], ['A', 'B', 'A'], true), /into itself/)
  store.move(['ÉTÉ.bin'], ['A', 'B', 'été.bin'], false)
  assert.equal(store.exact(['A', 'B', 'ÉTÉ.bin']), null)
  assert.ok(store.exact(['A', 'B', 'été.bin']))
  store.remove(['A'])
  assert.deepEqual(store.list(store.find([])!), [])

  // Reopening from the catalogue file must show exactly what was there before.
  await put(['left.txt'], Buffer.from('x'))
  const names = (s: typeof store) => s.list(s.find([])!).map((e) => e.name)
  assert.deepEqual(names(openStore(catalog, remote)), names(store))
})

test('cut off midway: the next try sends only what is missing, and identical files share no parts', async () => {
  const { state, catalog, remote, put, content } = setUp('resume')
  const data = randomBytes(80 * MB)
  state.sendLimit = 2
  await assert.rejects(put(['partial.bin'], data), /connection lost/)
  state.sendLimit = Infinity
  const reopened = openStore(catalog, remote)
  const item = await reopened.put(['partial.bin'], data.length, bodyOf(data))
  assert.equal(state.sent, 3)
  assert.equal(sha(await content(item)), sha(data))
  const twin = await reopened.put(['twin.bin'], data.length, bodyOf(data))
  assert.equal(new Set([item, twin].flatMap((i) => catalog.parts(i.id).map((p) => p.messageId))).size, 6)
})

test('a store with 20,000 files opens and grows quickly', async () => {
  const { catalog, remote } = setUp('large')
  const folder = catalog.addFolder(0, 'many')
  catalog.load({
    channelId: 1,
    nodes: [folder, ...Array.from({ length: 20_000 }, (_, i): Item => ({ ...folder, id: i + 2, parentId: folder.id, name: `file ${i}.jpg`, kind: 'file', size: 5 }))],
    parts: Array.from({ length: 20_000 }, (_, i) => ({ nodeId: i + 2, no: 1, messageId: i + 100, size: 5, hash: 'x'.repeat(64) })),
  })
  let at = performance.now()
  const store = openStore(catalog, remote)
  const opened = performance.now() - at
  at = performance.now()
  for (let i = 0; i < 100; i++) await store.put(['many', `added ${i}.txt`], 0, bodyOf(new Uint8Array(0)))
  const added = (performance.now() - at) / 100
  console.log(`TIMING 20,000 files: open ${opened.toFixed(0)} ms, add one file ${added.toFixed(1)} ms`)
  assert.ok(opened < 1000 && added < 50)
})

test('local endpoint: refuses without the token, and the whole store cannot be deleted', async () => {
  const server = await serve(setUp('server').store, () => {})
  const headers = { authorization: 'Bearer ' + server.token }
  assert.equal((await fetch(server.url)).status, 401)
  assert.equal((await fetch(server.url, { headers: { authorization: 'Bearer wrong' } })).status, 401)
  assert.equal((await fetch(server.url + '/x', { method: 'DELETE' })).status, 401)
  assert.equal((await fetch(server.url + '/', { method: 'DELETE', headers })).status, 403)
  assert.equal((await fetch(server.url + '/x', { method: 'DELETE', headers })).status, 404)
  server.close()

  const { store, live } = setUp('look only')
  const viewer = await serve(store, () => {}, () => {}, true)
  const refused = await fetch(viewer.url + '/new.txt', { method: 'PUT', body: 'x', headers: { authorization: 'Bearer ' + viewer.token } })
  assert.equal(refused.status, 403)
  assert.deepEqual(live('new.txt'), [])
  viewer.close()
})

test('a real drive through WinFsp', { timeout: 400_000 }, async (t) => {
  if (process.platform !== 'win32' || existsSync(root)) return t.skip()
  const { state, catalog, remote, store: seed, put, content, live, gone } = setUp('drive')
  const big = randomBytes(70 * MB + 12345)
  const photo = randomBytes(300_000)
  // Accents and symbols on purpose: names and text must survive the trip through Windows, rclone and WebDAV.
  const note = 'Crème brûlée, naïve café, Tiếng Việt, 日本語.\nLine two.\n'
  seed.makeFolder(['Résumés & café'])
  await put(['big movie.mp4'], big)
  await put(['Résumés & café', 'naïve & 100% #1 (Việt).md'], Buffer.from(note))
  await put(['Résumés & café', 'photo.jpg'], photo)

  const at = (...names: string[]) => join(root, ...names)
  const log = join(temp, 'rclone.log')
  const start = async () => {
    const server = await serve(openStore(catalog, remote), () => {})
    const drive = await mount({
      ...server, rclone: await prepare(async () => 'n'), place: LETTER, name: 'ecloud-test', cacheDir: join(temp, 'cache'), cacheSize: '5G', cacheAge: '1h', logFile: log,
    })
    return async () => {
      await drive.stop()
      server.close()
      await wait(1000)
    }
  }
  const until = async (what: string, done: () => boolean, seconds = 60) => {
    for (let i = 0; !done(); i++) {
      if (i > seconds * 10) assert.fail('waited too long: ' + what + '\n' + readFileSync(log, 'utf8').slice(-1500))
      await wait(100)
    }
  }
  // Returns how many MB this job fetched from Telegram.
  const measure = async (name: string, job: () => Promise<void>): Promise<number> => {
    const before = state.fetched
    const from = performance.now()
    await job()
    const ms = Math.round(performance.now() - from)
    await wait(1500) // include what is fetched ahead
    const pulled = (state.fetched - before) / MB
    console.log(`TIMING ${name}: fetched ${pulled.toFixed(2)} MB, ${ms} ms`)
    return pulled
  }

  const from = performance.now()
  let stop = await start()
  console.log(`TIMING drive appears: ${Math.round(performance.now() - from)} ms`)
  try {
    // --- Read ---
    assert.equal(await measure('list the folder', async () => {
      assert.deepEqual((await readdir(root)).sort(), ['Résumés & café', 'big movie.mp4'].sort())
      assert.equal(statSync(at('big movie.mp4')).size, big.length)
    }), 0)
    await measure('read the note', async () => assert.equal(await readFile(at('Résumés & café', 'naïve & 100% #1 (Việt).md'), 'utf8'), note))
    const pulled = await measure('read 1 KB inside a 70 MB file', async () => {
      const piece = Buffer.alloc(1000)
      const handle = await openFile(at('big movie.mp4'))
      await handle.read(piece, 0, 1000, 41 * MB + 77)
      await handle.close()
      assert.ok(piece.equals(big.subarray(41 * MB + 77, 41 * MB + 1077)))
    })
    assert.ok(pulled < 5, 'reading a piece must not fetch the whole file')
    await measure('read the whole 70 MB file', async () => assert.equal(sha(await readFile(at('big movie.mp4'))), sha(big)))
    // The middle was already cached, so rclone abandoned a connection above, and that one still fetched a single step: 1 MB plus the next 3 MB.
    const again = async () => assert.equal(sha(await readFile(at('big movie.mp4'))), sha(big))
    assert.ok((await measure('read it a second time', again)) <= 4)
    assert.equal(await measure('read it a third time', again), 0)

    // --- Create and edit ---
    await mkdir(at('New project', 'scene 1'), { recursive: true })
    const doc = at('New project', 'notes.txt')
    const text = async () => (await content(live('notes.txt')[0]!)).toString()
    await writeFile(doc, 'version one')
    assert.equal(await readFile(doc, 'utf8'), 'version one') // visible at once, before it is sent
    await until('send version one', () => live('notes.txt').length === 1)
    await writeFile(doc, 'version two')
    await until('send version two', () => gone('notes.txt').length === 1)
    assert.equal(await text(), 'version two')
    // How many programs save: write a temporary file, then rename it over the old one.
    await writeFile(at('New project', 'temp.tmp'), 'version three')
    await rename(at('New project', 'temp.tmp'), doc)
    await until('save through a temporary file', () => gone('notes.txt').length === 2 && live('notes.txt').length === 1)
    assert.equal(await text(), 'version three')
    assert.equal(await readFile(doc, 'utf8'), 'version three')

    const clip = randomBytes(70 * MB + 5)
    const source = join(temp, 'clip.mp4')
    await writeFile(source, clip)
    await copyFile(source, at('New project', 'scene 1', 'clip.mp4'))
    await until('send the video', () => live('clip.mp4').length === 1)
    assert.equal(sha(await content(live('clip.mp4')[0]!)), sha(clip))
    await writeFile(at('empty.txt'), '')
    await until('send the empty file', () => live('empty.txt').length === 1)

    // --- Rename and delete ---
    await rename(at('New project', 'scene 1'), at('Scene One'))
    assert.equal(sha(await readFile(at('Scene One', 'clip.mp4'))), sha(clip))
    const id = live('clip.mp4')[0]!.id
    await rename(at('Scene One', 'clip.mp4'), at('Scene One', 'Clip.mp4')) // only the case changes
    assert.deepEqual(live('Clip.mp4').map((i) => i.id), [id])
    await rm(at('Scene One'), { recursive: true })
    assert.ok(!existsSync(at('Scene One')))
    assert.equal(sha(await content(gone('Clip.mp4')[0]!)), sha(clip), 'the data stays on Telegram after deleting')

    // Offline while overwriting: the old version stays in the catalogue, and the new one goes up once back online.
    const good = live('notes.txt')[0]!.id
    state.sendLimit = 0
    await writeFile(doc, 'version four, offline')
    await wait(12_000)
    assert.deepEqual(live('notes.txt').map((i) => i.id), [good])
    assert.equal(await readFile(doc, 'utf8'), 'version four, offline')
    state.sendLimit = Infinity
    await until('send again once online', () => live('notes.txt')[0]?.id !== good, 120)

    // Turn the drive off after one part: after reopening, the file must finish by itself.
    state.sent = 0
    state.sendLimit = 1
    await copyFile(source, at('unfinished.mp4'))
    await until('send the first part', () => state.sent === 1)
    await stop()
    assert.equal(live('unfinished.mp4').length, 0)
    state.sendLimit = Infinity
    stop = await start()
    await until('resume after reopening', () => live('unfinished.mp4').length === 1, 120)
    assert.equal(readdirSync(join(temp, 'cache', 'vfs')).length, 1, 'reopening must use the same cache')
    assert.equal(state.sent, 3, 'parts already sent are not sent again')
    assert.equal(sha(await content(live('unfinished.mp4')[0]!)), sha(clip))
  } finally {
    state.sendLimit = Infinity
    await stop()
  }
  assert.ok(!existsSync(root), 'the drive must be gone once turned off')
})
