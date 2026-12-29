// Nhờ rclone (cùng WinFsp) hiện kho thành một ổ đĩa của Windows, và lo vùng tạm.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'

export interface MountOptions {
  url: string
  token: string
  rclone: string
  letter: string // ví dụ 'E:'
  name: string // hai ổ cùng tên thì không chạy cùng lúc được
  cacheDir: string // vùng tạm: phần file đang mở, đã giải mã
  cacheSize: string
  cacheAge: string // không dùng lâu hơn thế này thì xoá khỏi vùng tạm
  logFile: string
}

export async function mount(o: MountOptions) {
  if (existsSync(o.letter + '\\')) throw new Error(`Ổ ${o.letter} đang được dùng`)
  mkdirSync(o.cacheDir, { recursive: true })
  // Cổng và mã đổi sau mỗi lần chạy. Đưa qua file cấu hình thì tên vùng tạm vẫn giữ nguyên, nhờ vậy lần sau
  // rclone gửi tiếp được file còn dở. Đưa qua biến môi trường hay tham số thì mỗi lần thành một vùng tạm mới.
  const config = o.logFile + '.conf'
  // owncloud: loại này báo cả ngày giờ của file, nhờ đó biết file đã thay đổi.
  writeFileSync(config, `[ecloud]\ntype = webdav\nurl = ${o.url}\nvendor = owncloud\nbearer_token = ${o.token}\n`)
  const child = spawn(o.rclone, [
    'mount', 'ecloud:', o.letter,
    '--network-mode', '--volname', o.name, '-o', 'FileSecurity=D:P(A;;FA;;;WD)', // đủ quyền đọc, ghi, xoá
    '--transfers', '3', '--timeout', '1h', // mạng yếu thì một đoạn 32 MB có thể gửi rất lâu
    '--vfs-cache-mode', 'full', '--cache-dir', o.cacheDir,
    '--vfs-cache-max-size', o.cacheSize, '--vfs-cache-max-age', o.cacheAge,
    '--vfs-read-chunk-size', '1M', '--vfs-read-chunk-size-limit', '64M', '--buffer-size', '0',
    '--vfs-write-back', '2s', '--dir-cache-time', '24h', // chỉ ổ này sửa được sổ, nên không phải hỏi lại
    '--log-level', 'NOTICE', '--log-file', o.logFile,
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
    if (i === 600) {
      child.kill()
      throw new Error(`Ổ ${o.letter} không hiện lên, xem ${o.logFile}`)
    }
    await new Promise((done) => setTimeout(done, 50))
  }
  rmSync(config, { force: true }) // rclone đã đọc xong
  return { ended, stop: () => { child.kill(); return ended } }
}
