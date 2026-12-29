// rclone (with WinFsp) shows the store as a Windows drive and looks after the cache.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'

export interface MountOptions {
  url: string
  token: string
  rclone: string
  letter: string // such as 'E:'
  name: string // two drives with the same name cannot run at once
  cacheDir: string // cache: the pieces of open files, decrypted
  cacheSize: string
  cacheAge: string // anything unused for longer than this leaves the cache
  logFile: string
}

export async function mount(o: MountOptions) {
  if (existsSync(o.letter + '\\')) throw new Error(`Drive ${o.letter} is in use`)
  mkdirSync(o.cacheDir, { recursive: true })
  // The port and token change every run. Passing them in a config file keeps the cache name the same, so the next run
  // can finish sending what was left. Environment variables or arguments would create a new cache every time.
  const config = o.logFile + '.conf'
  // owncloud: this flavour also reports file dates, which is how changes are noticed.
  writeFileSync(config, `[ecloud]\ntype = webdav\nurl = ${o.url}\nvendor = owncloud\nbearer_token = ${o.token}\n`)
  const child = spawn(o.rclone, [
    'mount', 'ecloud:', o.letter,
    '--network-mode', '--volname', o.name, '-o', 'FileSecurity=D:P(A;;FA;;;WD)', // full rights to read, write and delete
    '--transfers', '3', '--timeout', '1h', // on a weak connection a 32 MB part can take very long
    '--vfs-cache-mode', 'full', '--cache-dir', o.cacheDir,
    '--vfs-cache-max-size', o.cacheSize, '--vfs-cache-max-age', o.cacheAge,
    '--vfs-read-chunk-size', '1M', '--vfs-read-chunk-size-limit', '64M', '--buffer-size', '0',
    '--vfs-write-back', '2s', '--dir-cache-time', '24h', // only this drive changes the catalogue, so there is no need to ask again
    '--log-level', 'NOTICE', '--log-file', o.logFile,
  ], {
    stdio: 'ignore',
    windowsHide: true,
    env: { ...process.env, RCLONE_CONFIG: config },
  })
  const ended = new Promise<string>((resolve) => {
    child.once('error', () => resolve('could not run rclone'))
    child.once('exit', (code) => resolve(`rclone stopped (code ${code}), see ${o.logFile}`))
  })
  let stopped: string | undefined
  ended.then((reason) => (stopped = reason))
  process.once('exit', () => child.kill())
  for (let i = 0; !existsSync(o.letter + '\\'); i++) {
    if (stopped) throw new Error(stopped)
    if (i === 600) {
      child.kill()
      throw new Error(`Drive ${o.letter} did not appear, see ${o.logFile}`)
    }
    await new Promise((done) => setTimeout(done, 50))
  }
  rmSync(config, { force: true }) // rclone has read it by now
  return { ended, stop: () => { child.kill(); return ended } }
}
