// ecloud as a Windows drive.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { advice } from './advice.ts'
import { ask } from './ask.ts'
import { openBackup } from './backup.ts'
import { openCatalog } from './catalog.ts'
import * as config from './config.ts'
import { enter } from './gate.ts'
import { prepare } from './install.ts'
import { letterFor } from './letter.ts'
import { mount } from './mount.ts'
import { secrets } from './secrets.ts'
import { serve } from './server.ts'
import { openStore } from './store.ts'
import * as telegram from './telegram.ts'

const say = (text: string) => console.log(text)
const browse = (what: string) => spawn('explorer.exe', [what], { detached: true, stdio: 'ignore' }).unref()

function stop(error: Error): never {
  console.error('Could not start:', error.message)
  process.exit(1)
}

async function main(): Promise<void> {
  const catalog = openCatalog(config.catalogFile)
  const letter = letterFor(catalog, config.wantedLetter)
  if (existsSync(letter + '\\')) throw new Error(`Drive ${letter} is in use. ecloud may already be open; if not, pick another letter as shown in .env.example`)
  const rclone = await prepare(ask)
  const backup = openBackup(catalog, telegram, say)

  // With a catalogue on this PC the drive appears at once and Telegram connects behind it. The first run has to finish its questions first.
  const entering = enter({ ask, say, browse, catalog, telegram, secrets, backup })
  if (catalog.get('channel') === null || !existsSync(telegram.SESSION)) await entering
  entering.then(() => { if (!backup.isSaved()) backup.schedule() }, stop)

  const store = openStore(catalog, {
    range(messageId) {
      const read = telegram.rangeReader(messageId)
      return (offset, limit) => entering.then(() => read(offset, limit))
    },
    send: (data) => entering.then(() => telegram.send(data)),
    stillThere: (messageId) => entering.then(() => telegram.stillThere(messageId)),
  }, () => void entering.then(backup.schedule))

  const server = await serve(store, (error) => say('Error, will retry: ' + error), (name) => say('Saved to the store: ' + name))
  const drive = await mount({ ...config, ...server, letter, rclone, name: 'ecloud' })
  say(`Drive ${letter} is ready. Closing this window turns it off.`)
  say('A file you copy in is only safe once "Saved to the store" appears. If you close too early, sending resumes next time.')
  browse(letter + '\\')
  void entering.then(telegram.safety).then((found) => advice(found).forEach(say)).catch(() => {}) // only a reminder, so a failed check is ignored
  for (const signal of ['SIGINT', 'SIGHUP', 'SIGTERM'] as const) process.once(signal, () => void drive.stop())
  say(await drive.ended)
}

main().then(() => process.exit(), stop)
