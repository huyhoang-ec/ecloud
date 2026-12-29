// A real folder on a Mac, made by rclone over NFS, and the Keychain. Only Telegram is fake.
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs'
import { open as openFile, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { openCatalog } from '../src/catalog.ts'
import { useMaster } from '../src/crypto.ts'
import { isMac, isMounted, lock, prepareMac, unlock } from '../src/mac.ts'
import { mount } from '../src/mount.ts'
import { serve } from '../src/server.ts'
import { openStore } from '../src/store.ts'
import { newSecret, open } from '../src/vault.ts'
import { fakeTelegram } from './fakes.ts'

const MB = 1024 * 1024
const sha = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')

test('Mac: the Keychain locks the saved sign-in', { skip: !isMac }, () => {
  const locked = lock(Buffer.from('plain-text-value'))
  assert.ok(!locked.includes('plain-text-value'))
  assert.equal(unlock(locked).toString(), 'plain-text-value')
  locked[locked.length - 1]! ^= 1
  assert.throws(() => unlock(locked))
})

test('Mac: a real folder to look into', { skip: !isMac, timeout: 400_000 }, async () => {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), 'ecloud-test-')))
  const place = join(temp, 'ecloud-drive')
  const log = join(temp, 'rclone.log')
  useMaster(await open(newSecret()))
  const catalog = openCatalog(join(temp, 'catalog.db'))
  const { state, session } = fakeTelegram()
  const store = openStore(catalog, session())
  const put = (path: string[], data: Uint8Array) => store.put(path, data.length, (async function* () { yield data })())
  const movie = randomBytes(70 * MB + 12345)
  const folder = 'Résumés & Tiếng Việt'
  store.makeFolder([folder])
  await put(['movie.mp4'], movie)
  await put([folder, 'ghi chú 100% #1.md'], Buffer.from('Xin chào'))
  const revision = catalog.revision()

  await assert.rejects(prepareMac(async () => 'n', temp))
  const rclone = await prepareMac(async () => 'y', temp)
  const server = await serve(store, () => {}, () => {}, true)
  const drive = await mount({ ...server, rclone, place, name: 'ecloud', cacheDir: join(temp, 'cache'), cacheSize: '5G', cacheAge: '1h', logFile: log })
  try {
    assert.deepEqual((await readdir(place)).map((name) => name.normalize('NFC')).sort(), [folder, 'movie.mp4'].sort())
    assert.equal(statSync(join(place, 'movie.mp4')).size, movie.length)
    // Mac programs may spell accents either way.
    for (const form of ['NFC', 'NFD']) assert.equal(await readFile(join(place, folder.normalize(form), 'ghi chú 100% #1.md'.normalize(form)), 'utf8'), 'Xin chào', form)

    state.fetched = 0
    const piece = Buffer.alloc(1000)
    const handle = await openFile(join(place, 'movie.mp4'))
    await handle.read(piece, 0, 1000, 41 * MB + 77)
    await handle.close()
    assert.ok(piece.equals(movie.subarray(41 * MB + 77, 41 * MB + 1077)))
    console.log(`TIMING read 1 KB inside a 70 MB file: fetched ${(state.fetched / MB).toFixed(2)} MB`)
    assert.ok(state.fetched < 20 * MB, 'reading a piece must not fetch the whole file')
    const from = performance.now()
    assert.equal(sha(await readFile(join(place, 'movie.mp4'))), sha(movie))
    const seconds = (performance.now() - from) / 1000
    console.log(`TIMING read 70 MB: ${seconds.toFixed(1)} s`)
    assert.ok(seconds < 30)

    await assert.rejects(writeFile(join(place, 'new.txt'), 'x'))
    await assert.rejects(writeFile(join(place, 'movie.mp4'), 'x'))
    await assert.rejects(rm(join(place, 'movie.mp4')))
    assert.equal(catalog.revision(), revision, 'nothing may change in the store')
  } catch (error) {
    console.log(existsSync(log) ? readFileSync(log, 'utf8').slice(-3000) : 'no log')
    throw error
  } finally {
    await drive.stop()
    server.close()
    catalog.close()
  }
  assert.ok(!isMounted(place), 'the folder must be empty again once turned off')
  rmSync(temp, { recursive: true, force: true })
})
