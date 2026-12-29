// Create a store, reopen it, change PC, lose a PC, and use two PCs.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { advice } from '../src/advice.ts'
import { openBackup } from '../src/backup.ts'
import { openCatalog, type Catalog } from '../src/catalog.ts'
import { enter } from '../src/gate.ts'
import { chooseLanguage } from '../src/language.ts'
import { letterFor } from '../src/letter.ts'
import { undelete } from '../src/undelete.ts'
import { speak } from '../src/words.ts'
import { API, fakeSecrets, fakeTelegram } from './fakes.ts'

type Answer = string | ((said: string) => string) // a function gets to see what the window has printed
type World = ReturnType<typeof fakeTelegram>
interface Machine { catalog: Catalog; secrets: ReturnType<typeof fakeSecrets> }
const machine = (): Machine => ({ catalog: openCatalog(':memory:'), secrets: fakeSecrets() })

async function run(world: World, { catalog, secrets }: Machine, answers: Answer[], viewing = false) {
  const said: string[] = []
  const opened: string[] = []
  const say = (text: string) => void said.push(text)
  const telegram = world.session()
  const backup = openBackup(catalog, telegram, say)
  await enter({
    catalog, secrets, telegram, backup, say, viewing,
    browse: (url) => void opened.push(url),
    async ask(question) {
      const answer = answers.shift()
      if (answer === undefined) assert.fail('unexpected question: ' + question)
      return typeof answer === 'string' ? answer : answer(said.join('\n'))
    },
  })
  assert.equal(answers.length, 0, 'some answers were never used')
  return { said: said.join('\n'), backup, opened }
}
const codeIn = (said: string) => /RECOVERY CODE: +([0-9A-Z-]{39})/.exec(said)![1]!
const last4 = (said: string) => codeIn(said).slice(-4)
const names = (catalog: Catalog) => catalog.items().map((i) => i.name)
const part = (messageId: number) => [{ no: 1, messageId, size: 5, hash: '' }]

test('create a store, reopen it, change PC, damaged backup, create another store', async () => {
  const world = fakeTelegram()
  const home = machine()
  const { said, backup, opened } = await run(world, home, ['text', API, '123', 'f'.repeat(32), '123', API, '0912345678', 'XXXX', (s) => last4(s).toLowerCase()])
  assert.deepEqual(opened, ['https://my.telegram.org']) // several wrong answers still open the page only once
  const code = codeIn(said)
  const master = await home.secrets.getItem('master')
  assert.deepEqual((await run(world, home, ['0912345678'])).opened, []) // reopening asks nothing but the question of the fake Telegram

  home.catalog.addFile(0, 'one.mp4', 5, part(1001))
  await backup.backUp()
  assert.ok(backup.isSaved())
  home.catalog.addFile(0, 'hai.mp4', 5, part(1002))
  assert.ok(!backup.isSaved())
  await backup.backUp()

  // The user renamed the channel and the newest backup is damaged: the store is still found, one backup earlier.
  world.state.titles.set(1, 'eCloud Storage')
  const newest = [...world.state.messages.values()].at(-1)!
  newest.data = Uint8Array.from(newest.data, (byte, i) => (i === 60 ? byte ^ 1 : byte))
  const laptop = machine()
  const wrong = (code[0] === '0' ? '1' : '0') + code.slice(1)
  await run(world, laptop, ['123', API, '0912345678', 'linh tinh', wrong, code.toLowerCase()])
  assert.deepEqual(names(laptop.catalog), ['one.mp4'])
  assert.deepEqual(laptop.catalog.parts(1), part(1001))
  assert.equal(await laptop.secrets.getItem('master'), master)

  // The catalogue file is lost but the PC still has the key: rebuilt without asking for the code.
  await run(world, { catalog: openCatalog(':memory:'), secrets: laptop.secrets }, ['0912345678'])

  // Create a new store instead of restoring: the old one is untouched and the key is different.
  const other = machine()
  const count = world.state.messages.size
  await run(world, other, ['123', API, '0912345678', '', last4])
  assert.equal(other.catalog.get('channel'), '2')
  assert.equal(world.state.messages.size, count + 1)
  assert.notEqual(await other.secrets.getItem('master'), master)

  // The account sees both stores: a code opens the store it belongs to, even when the other one is newer.
  const third = machine()
  await run(world, third, ['123', API, '0912345678', code])
  assert.equal(third.catalog.get('channel'), '1')
  assert.deepEqual(names(third.catalog), ['one.mp4'])
})

test('drive letter: picks a free one once and keeps it, older stores stay on E:', () => {
  const fresh = openCatalog(':memory:')
  assert.equal(letterFor(fresh, 'K:', () => ''), 'K:')
  assert.equal(letterFor(fresh, undefined, () => 'C:\\ E:\\ F:\\'), 'G:')
  assert.equal(letterFor(fresh, undefined, () => 'G:\\'), 'G:')
  const old = openCatalog(':memory:')
  old.set('channel', 1)
  assert.equal(letterFor(old, undefined, () => 'E:\\'), 'E:')
})

test('language: asked once and remembered, .env wins, and setup then speaks it', async (t) => {
  t.after(() => speak('en'))
  const home = machine()
  const answers = ['x', '', '2']
  await chooseLanguage(home.catalog, async () => answers.shift() ?? assert.fail('asked too often'))
  await chooseLanguage(home.catalog, async () => assert.fail('asked again'))
  const { said } = await run(fakeTelegram(), home, ['123', API, '0912345678', (s) => /MÃ KHÔI PHỤC: +(\S+)/.exec(s)![1]!.slice(-4)])
  assert.match(said, /Trình duyệt sẽ mở/)
  assert.doesNotMatch(said, /Your browser/)
  await chooseLanguage(home.catalog, async () => assert.fail('asked again'), 'en')
  assert.match(advice({ twoStep: false, spareAdmin: false }).join(), /two-step/)
})

test('safety reminders only show what is not done yet', () => {
  assert.equal(advice({ twoStep: true, spareAdmin: true }).length, 0)
  assert.match(advice({ twoStep: false, spareAdmin: true }).join(), /two-step/)
  assert.doesNotMatch(advice({ twoStep: true, spareAdmin: false }).join(), /two-step/)
})

test('two PCs: take the new catalogue when the other one wrote, stop when both did', async () => {
  const world = fakeTelegram()
  const a = machine()
  const b = machine()
  const { said, backup: backupA } = await run(world, a, ['123', API, '0912345678', last4])
  const { backup: backupB } = await run(world, b, ['123', API, '0912345678', codeIn(said)])
  b.catalog.addFile(0, 'from PC B.mp4', 5, part(1001))
  await backupB.backUp()
  await assert.rejects(run(world, a, ['0912345678']), /latest catalogue has been fetched/)
  assert.deepEqual(names(a.catalog), ['from PC B.mp4'])
  await run(world, a, ['0912345678'])

  a.catalog.addFile(0, 'from PC A.mp4', 5, part(1002))
  await backupA.backUp()
  b.catalog.addFile(0, 'B writes again.mp4', 5, part(1003))
  await assert.rejects(run(world, b, ['0912345678']), /not backed up/)
  assert.deepEqual(names(b.catalog), ['from PC B.mp4', 'B writes again.mp4'])
})

test('a Mac only looks: never creates a store or sends anything, and opens with the newest catalogue', async () => {
  const world = fakeTelegram()
  await assert.rejects(run(world, machine(), ['123', API, '0912345678'], true), /on Windows first/)
  assert.equal(world.state.titles.size, 0)

  const home = machine()
  const { said, backup } = await run(world, home, ['123', API, '0912345678', last4])
  const mac = machine()
  await run(world, mac, ['123', API, '0912345678', '', codeIn(said)], true) // an empty answer asks again
  home.catalog.addFile(0, 'new.mp4', 5, part(1001))
  await backup.backUp()
  const count = world.state.messages.size
  const again = await run(world, mac, ['0912345678'], true)
  assert.deepEqual(names(mac.catalog), ['new.mp4'])
  assert.ok(again.backup.isSaved())
  assert.equal(world.state.messages.size, count)
  await run(world, home, ['0912345678']) // Windows does not notice the Mac
})

test('keeps only 10 backups within one day', async () => {
  const world = fakeTelegram()
  const home = machine()
  const { backup } = await run(world, home, ['123', API, '0912345678', last4])
  for (let i = 1; i <= 14; i++) {
    home.catalog.addFile(0, `${i}.mp4`, 5, part(1000 + i))
    await backup.backUp()
  }
  assert.equal(world.state.messages.size, 10)
})

test('bring back deleted things: a folder with its contents, numbered when the name is taken', () => {
  const catalog = openCatalog(':memory:')
  const folder = catalog.addFolder(0, 'Project')
  const old = catalog.addFile(folder.id, 'a.txt', 5, part(1))
  const newer = catalog.addFile(folder.id, 'a.txt', 5, part(2), old.id)
  const inner = catalog.addFolder(folder.id, 'scene')
  const clip = catalog.addFile(inner.id, 'clip.mp4', 5, part(3))
  for (const id of [newer.id, clip.id, inner.id, folder.id]) catalog.trash(id)
  const again = catalog.addFolder(0, 'project')
  assert.equal(undelete(catalog, folder.id), 4)
  const live = new Map(catalog.items().filter((i) => i.deletedAt === null).map((i) => [i.id, i]))
  assert.equal(live.get(folder.id)!.name, 'Project (1)')
  assert.deepEqual([...live.keys()].sort(), [folder.id, newer.id, inner.id, clip.id, again.id].sort())
  catalog.trash(folder.id)
  assert.equal(undelete(catalog, old.id), 1) // its folder is deleted, so it goes to the top
  assert.equal(catalog.items().find((i) => i.id === old.id)!.parentId, 0)
  assert.throws(() => undelete(catalog, 999))
})
