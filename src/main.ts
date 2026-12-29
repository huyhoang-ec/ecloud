// ecloud as a Windows drive, or as a folder to look into on a Mac.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { advice } from './advice.ts'
import { ask } from './ask.ts'
import { openBackup } from './backup.ts'
import { openCatalog } from './catalog.ts'
import * as config from './config.ts'
import { enter } from './gate.ts'
import { prepare } from './install.ts'
import { chooseLanguage } from './language.ts'
import { letterFor } from './letter.ts'
import { freePlace, isMac, PLACE } from './mac.ts'
import { mount } from './mount.ts'
import { secrets } from './secrets.ts'
import { serve } from './server.ts'
import { openStore } from './store.ts'
import * as telegram from './telegram.ts'
import { t } from './words.ts'

const say = (text: string) => console.log(text)
const browse = (what: string) => spawn(isMac ? 'open' : 'explorer.exe', [what], { detached: true, stdio: 'ignore' }).unref()

function stop(error: Error): never {
  console.error(t.couldNotStart, error.message)
  process.exit(1)
}

async function main(): Promise<void> {
  const catalog = openCatalog(config.catalogFile)
  await chooseLanguage(catalog, ask, config.wantedLanguage)
  const place = isMac ? PLACE : letterFor(catalog, config.wantedLetter)
  if (isMac) freePlace(place)
  else if (existsSync(place + '\\')) throw new Error(t.letterInUse(place))
  const rclone = await prepare(ask)
  const backup = openBackup(catalog, telegram, say)

  // With a catalogue on this PC the drive appears at once and Telegram connects behind it. The first run has to finish its questions first.
  // A Mac always waits, because the newest catalogue comes from Windows, and it never sends anything back.
  const entering = enter({ ask, say, browse, catalog, telegram, secrets, backup, viewing: isMac })
  if (isMac || catalog.get('channel') === null || !existsSync(telegram.SESSION)) await entering
  entering.then(() => { if (!isMac && !backup.isSaved()) backup.schedule() }, stop)

  const store = openStore(catalog, {
    range(messageId) {
      const read = telegram.rangeReader(messageId)
      return (offset, limit) => entering.then(() => read(offset, limit))
    },
    send: (data) => entering.then(() => telegram.send(data)),
    stillThere: (messageId) => entering.then(() => telegram.stillThere(messageId)),
  }, () => void entering.then(backup.schedule))

  const server = await serve(store, (error) => say(t.willRetry + error), (name) => say(t.saved + name), isMac)
  const drive = await mount({ ...config, ...server, place, rclone, name: 'ecloud' })
  say(t.ready(place))
  say(isMac ? t.viewHint : t.readyHint)
  browse(isMac ? place : place + '\\')
  void entering.then(telegram.safety).then((found) => advice(found).forEach(say)).catch(() => {}) // only a reminder, so a failed check is ignored
  for (const signal of ['SIGINT', 'SIGHUP', 'SIGTERM'] as const) process.once(signal, () => void drive.stop())
  say(await drive.ended)
}

main().then(() => process.exit(), stop)
