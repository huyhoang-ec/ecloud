// Kiểm tra máy đã đủ đồ để chạy ổ đĩa chưa, thiếu gì thì hỏi rồi mới cài.
import { spawnSync } from 'node:child_process'
import { existsSync, globSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'

const here = import.meta.dirname
const root = join(here, '..')
const { LOCALAPPDATA, 'ProgramFiles(x86)': PROGRAMS = 'C:\\Program Files (x86)' } = process.env

function stop(message) {
  console.error(message)
  process.exit(1)
}
// Các lệnh dưới đây đều viết sẵn, không ghép chữ từ bên ngoài vào.
const run = (command, cwd = root) => spawnSync(command, { cwd, shell: true, stdio: 'inherit' }).status === 0

if (process.platform !== 'win32') stop('Ổ đĩa này chỉ chạy trên Windows.')
if (Number(process.versions.node.split('.')[0]) < 24) stop('Cần Node.js 24 trở lên: https://nodejs.org')
if (!existsSync(join(root, '.env'))) stop('Chưa có file .env: hãy chép .env.example thành .env rồi điền, xem README.md.')

for (const [dir, sample] of [[root, 'vite'], [here, '@mtcute/node']]) {
  if (existsSync(join(dir, 'node_modules', sample))) continue
  console.log('Đang tải thư viện, chỉ lần đầu mới cần...')
  if (!run('npm ci --no-fund --no-audit', dir)) stop('Tải thư viện không thành công, hãy kiểm tra mạng rồi chạy lại.')
}

const missing = [
  ['WinFsp.WinFsp', existsSync(join(PROGRAMS, 'WinFsp/bin/winfsp-x64.dll'))],
  ['Rclone.Rclone', globSync('Microsoft/WinGet/Packages/Rclone.Rclone_*/rclone-*/rclone.exe', { cwd: LOCALAPPDATA }).length > 0
    || spawnSync('where', ['rclone'], { stdio: 'ignore' }).status === 0],
].filter(([, found]) => !found).map(([id]) => id)

if (missing.length > 0) {
  const line = createInterface({ input: process.stdin, output: process.stdout })
  const answer = await line.question(`Cần cài thêm phần mềm miễn phí: ${missing.join(', ')}. Cài bằng winget? (y/n) `)
  line.close()
  if (answer.trim().toLowerCase() !== 'y') stop('Chưa cài nên chưa chạy được ổ đĩa.')
  for (const id of missing) if (!run(`winget install --id ${id} -e --source winget`)) stop(`Không cài được ${id}.`)
}
