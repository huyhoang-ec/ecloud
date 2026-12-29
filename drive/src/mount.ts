// Nhờ rclone (cùng WinFsp) hiện kho thành một ổ đĩa của Windows, và lo vùng tạm.
import { spawn } from 'node:child_process'
import { existsSync, globSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export interface MountOptions {
  url: string
  token: string
  letter: string // ví dụ 'E:'
  name: string // hai ổ cùng tên thì không chạy cùng lúc được
  cacheDir: string // vùng tạm: phần file đang mở, đã giải mã
  cacheSize: string
  cacheAge: string // không dùng lâu hơn thế này thì xoá khỏi vùng tạm
  logFile: string
}

function findRclone(): string {
  // Vừa cài xong thì cửa sổ cũ chưa biết đường dẫn, nên tìm thẳng trong chỗ winget cài.
  const pattern = 'Microsoft/WinGet/Packages/Rclone.Rclone_*/rclone-*/rclone.exe'
  const [found] = globSync(pattern, { cwd: process.env.LOCALAPPDATA })
  return found ? join(process.env.LOCALAPPDATA!, found) : 'rclone'
}

export async function mount(o: MountOptions) {
  if (existsSync(o.letter + '\\')) throw new Error(`Ổ ${o.letter} đang được dùng`)
  mkdirSync(o.cacheDir, { recursive: true })
  // Cổng và mã đổi sau mỗi lần chạy. Đưa qua file cấu hình thì tên vùng tạm vẫn giữ nguyên, nhờ vậy lần sau
  // rclone gửi tiếp được file còn dở. Đưa qua biến môi trường hay tham số thì mỗi lần thành một vùng tạm mới.
  const config = o.logFile + '.conf'
  // owncloud: loại này báo cả ngày giờ của file, nhờ đó biết file đã thay đổi.
  writeFileSync(config, `[ecloud]\ntype = webdav\nurl = ${o.url}\nvendor = owncloud\nbearer_token = ${o.token}\n`)
  const child = spawn(findRclone(), [
    'mount', 'ecloud:', o.letter,
    '--network-mode', '--volname', o.name, '-o', 'FileSecurity=D:P(A;;FA;;;WD)', // đủ quyền đọc, ghi, xoá
    '--transfers', '3', '--timeout', '1h', // mạng yếu thì một đoạn 32 MB có thể gửi rất lâu
    '--vfs-cache-mode', 'full', '--cache-dir', o.cacheDir,
    '--vfs-cache-max-size', o.cacheSize, '--vfs-cache-max-age', o.cacheAge,
    '--vfs-read-chunk-size', '1M', '--vfs-read-chunk-size-limit', '64M', '--buffer-size', '0',
    '--dir-cache-time', '30s', '--log-level', 'NOTICE', '--log-file', o.logFile,
  ], {
    stdio: 'ignore',
    windowsHide: true,
    env: { ...process.env, RCLONE_CONFIG: config },
  })
  const ended = new Promise<string>((resolve) => {
    child.once('error', () => resolve('không chạy được rclone'))
    child.once('exit', (code) => resolve(`rclone đã dừng (mã ${code}), xem ${o.logFile}`))
  })
  let stopped: string | undefined
  ended.then((reason) => (stopped = reason))
  process.once('exit', () => child.kill())
  for (let i = 0; !existsSync(o.letter + '\\'); i++) {
    if (stopped) throw new Error(stopped)
    if (i === 150) {
      child.kill()
      throw new Error(`Ổ ${o.letter} không hiện lên, xem ${o.logFile}`)
    }
    await new Promise((done) => setTimeout(done, 200))
  }
  rmSync(config, { force: true }) // rclone đã đọc xong
  return { ended, stop: () => { child.kill(); return ended } }
}
