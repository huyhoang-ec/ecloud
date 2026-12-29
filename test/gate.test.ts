// Lập kho, mở lại, đổi máy, hỏng máy, và dùng hai máy.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { advice } from '../src/advice.ts'
import { openBackup } from '../src/backup.ts'
import { openCatalog, type Catalog } from '../src/catalog.ts'
import { enter } from '../src/gate.ts'
import { letterFor } from '../src/letter.ts'
import { undelete } from '../src/undelete.ts'
import { API, fakeSecrets, fakeTelegram } from './fakes.ts'

type Answer = string | ((said: string) => string) // hàm thì được xem những gì cửa sổ đã in ra
type World = ReturnType<typeof fakeTelegram>
interface Machine { catalog: Catalog; secrets: ReturnType<typeof fakeSecrets> }
const machine = (): Machine => ({ catalog: openCatalog(':memory:'), secrets: fakeSecrets() })

async function run(world: World, { catalog, secrets }: Machine, answers: Answer[]) {
  const said: string[] = []
  const opened: string[] = []
  const say = (text: string) => void said.push(text)
  const telegram = world.session()
  const backup = openBackup(catalog, telegram, say)
  await enter({
    catalog, secrets, telegram, backup, say,
    browse: (url) => void opened.push(url),
    async ask(question) {
      const answer = answers.shift()
      if (answer === undefined) assert.fail('hỏi thừa: ' + question)
      return typeof answer === 'string' ? answer : answer(said.join('\n'))
    },
  })
  assert.equal(answers.length, 0, 'còn câu trả lời chưa dùng')
  return { said: said.join('\n'), backup, opened }
}
const codeIn = (said: string) => /MÃ KHÔI PHỤC: +([0-9A-Z-]{39})/.exec(said)![1]!
const last4 = (said: string) => codeIn(said).slice(-4)
const names = (catalog: Catalog) => catalog.items().map((i) => i.name)
const part = (messageId: number) => [{ no: 1, messageId, size: 5, hash: '' }]

test('lập kho, mở lại, đổi máy, bản sao lưu hỏng, lập kho khác', async () => {
  const world = fakeTelegram()
  const home = machine()
  const { said, backup, opened } = await run(world, home, ['chữ', API, '123', 'f'.repeat(32), '123', API, '0912345678', 'XXXX', (s) => last4(s).toLowerCase()])
  assert.deepEqual(opened, ['https://my.telegram.org']) // nhập sai nhiều lần cũng chỉ mở trang một lần
  const code = codeIn(said)
  const master = await home.secrets.getItem('master')
  assert.deepEqual((await run(world, home, ['0912345678'])).opened, []) // mở lại: không hỏi gì ngoài phần Telegram giả

  home.catalog.addFile(0, 'một.mp4', 5, part(1001))
  await backup.backUp()
  assert.ok(backup.isSaved())
  home.catalog.addFile(0, 'hai.mp4', 5, part(1002))
  assert.ok(!backup.isSaved())
  await backup.backUp()

  // Người dùng đổi tên kênh, và bản sao lưu mới nhất bị hỏng: vẫn tìm ra kho, lùi về bản liền trước.
  world.state.titles.set(1, 'eCloud Storage')
  const newest = [...world.state.messages.values()].at(-1)!
  newest.data = Uint8Array.from(newest.data, (byte, i) => (i === 60 ? byte ^ 1 : byte))
  const laptop = machine()
  const wrong = (code[0] === '0' ? '1' : '0') + code.slice(1)
  await run(world, laptop, ['123', API, '0912345678', 'linh tinh', wrong, code.toLowerCase()])
  assert.deepEqual(names(laptop.catalog), ['một.mp4'])
  assert.deepEqual(laptop.catalog.parts(1), part(1001))
  assert.equal(await laptop.secrets.getItem('master'), master)

  // Mất file sổ nhưng máy còn nhớ chìa: tự dựng lại, không hỏi mã.
  await run(world, { catalog: openCatalog(':memory:'), secrets: laptop.secrets }, ['0912345678'])

  // Không khôi phục mà lập kho mới: kho cũ còn nguyên, chìa khác hẳn.
  const other = machine()
  const count = world.state.messages.size
  await run(world, other, ['123', API, '0912345678', '', last4])
  assert.equal(other.catalog.get('channel'), '2')
  assert.equal(world.state.messages.size, count + 1)
  assert.notEqual(await other.secrets.getItem('master'), master)

  // Tài khoản thấy cả hai kho: mã của kho nào thì mở đúng kho đó, dù kho kia mới hơn.
  const third = machine()
  await run(world, third, ['123', API, '0912345678', code])
  assert.equal(third.catalog.get('channel'), '1')
  assert.deepEqual(names(third.catalog), ['một.mp4'])
})

test('chữ cái ổ đĩa: tự chọn chữ trống một lần rồi giữ nguyên, kho cũ vẫn là E:', () => {
  const fresh = openCatalog(':memory:')
  assert.equal(letterFor(fresh, 'K:', () => ''), 'K:')
  assert.equal(letterFor(fresh, undefined, () => 'C:\\ E:\\ F:\\'), 'G:')
  assert.equal(letterFor(fresh, undefined, () => 'G:\\'), 'G:')
  const old = openCatalog(':memory:')
  old.set('channel', 1)
  assert.equal(letterFor(old, undefined, () => 'E:\\'), 'E:')
})

test('lời nhắc an toàn chỉ hiện những việc chưa làm', () => {
  assert.equal(advice({ twoStep: true, spareAdmin: true }).length, 0)
  assert.match(advice({ twoStep: false, spareAdmin: true }).join(), /hai lớp/)
  assert.doesNotMatch(advice({ twoStep: true, spareAdmin: false }).join(), /hai lớp/)
})

test('hai máy: máy kia vừa ghi thì lấy sổ mới, hai bên cùng ghi thì dừng lại', async () => {
  const world = fakeTelegram()
  const a = machine()
  const b = machine()
  const { said, backup: backupA } = await run(world, a, ['123', API, '0912345678', last4])
  const { backup: backupB } = await run(world, b, ['123', API, '0912345678', codeIn(said)])
  b.catalog.addFile(0, 'từ máy B.mp4', 5, part(1001))
  await backupB.backUp()
  await assert.rejects(run(world, a, ['0912345678']), /Đã lấy sổ mới nhất/)
  assert.deepEqual(names(a.catalog), ['từ máy B.mp4'])
  await run(world, a, ['0912345678'])

  a.catalog.addFile(0, 'từ máy A.mp4', 5, part(1002))
  await backupA.backUp()
  b.catalog.addFile(0, 'B lại ghi.mp4', 5, part(1003))
  await assert.rejects(run(world, b, ['0912345678']), /chưa sao lưu/)
  assert.deepEqual(names(b.catalog), ['từ máy B.mp4', 'B lại ghi.mp4'])
})

test('chỉ giữ 10 bản sao lưu trong một ngày', async () => {
  const world = fakeTelegram()
  const home = machine()
  const { backup } = await run(world, home, ['123', API, '0912345678', last4])
  for (let i = 1; i <= 14; i++) {
    home.catalog.addFile(0, `${i}.mp4`, 5, part(1000 + i))
    await backup.backUp()
  }
  assert.equal(world.state.messages.size, 10)
})

test('lấy lại thứ đã xoá: thư mục kèm những gì bên trong, trùng tên thì đánh số', () => {
  const catalog = openCatalog(':memory:')
  const folder = catalog.addFolder(0, 'Dự án')
  const old = catalog.addFile(folder.id, 'a.txt', 5, part(1))
  const newer = catalog.addFile(folder.id, 'a.txt', 5, part(2), old.id)
  const inner = catalog.addFolder(folder.id, 'cảnh')
  const clip = catalog.addFile(inner.id, 'clip.mp4', 5, part(3))
  for (const id of [newer.id, clip.id, inner.id, folder.id]) catalog.trash(id)
  const again = catalog.addFolder(0, 'dự án')
  assert.equal(undelete(catalog, folder.id), 4)
  const live = new Map(catalog.items().filter((i) => i.deletedAt === null).map((i) => [i.id, i]))
  assert.equal(live.get(folder.id)!.name, 'Dự án (1)')
  assert.deepEqual([...live.keys()].sort(), [folder.id, newer.id, inner.id, clip.id, again.id].sort())
  catalog.trash(folder.id)
  assert.equal(undelete(catalog, old.id), 1) // thư mục chứa nó đã xoá thì ra ngoài cùng
  assert.equal(catalog.items().find((i) => i.id === old.id)!.parentId, 0)
  assert.throws(() => undelete(catalog, 999))
})
