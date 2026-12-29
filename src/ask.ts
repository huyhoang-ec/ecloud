// Hỏi một câu trong cửa sổ ecloud. hidden: không hiện chữ đang gõ, dùng cho mật khẩu.
import { createInterface } from 'node:readline'
import { Writable } from 'node:stream'

export type Ask = (question: string, hidden?: boolean) => Promise<string>

export const ask: Ask = (question, hidden = false) => {
  if (!process.stdin.isTTY) throw new Error('Cần đăng nhập: hãy mở bằng ecloud.cmd')
  let muted = false
  const output = new Writable({
    write(chunk, _, done) {
      if (!muted) process.stdout.write(chunk)
      done()
    },
  })
  return new Promise((resolve) => {
    const line = createInterface({ input: process.stdin, output, terminal: true })
    line.once('SIGINT', () => process.exit())
    line.question(question + (hidden ? ' (gõ sẽ không hiện chữ): ' : ': '), (answer) => {
      line.close()
      if (hidden) process.stdout.write('\n')
      resolve(hidden ? answer : answer.trim())
    })
    muted = hidden
  })
}
