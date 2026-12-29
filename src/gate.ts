// The way into the store: sign in to Telegram, create a store, or rebuild one from its recovery code.
import type { Ask } from './ask.ts'
import type { openBackup } from './backup.ts'
import type { Catalog } from './catalog.ts'
import { useMaster } from './crypto.ts'
import type * as telegramModule from './telegram.ts'
import * as vault from './vault.ts'

export interface Doors {
  ask: Ask
  say(text: string): void
  browse(url: string): void // open a web page
  catalog: Catalog
  telegram: Pick<typeof telegramModule, 'start' | 'isWrongApi' | 'explain' | 'findStores' | 'openChannel' | 'createChannel' | 'backupName'>
  secrets: { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<void> }
  backup: Pick<ReturnType<typeof openBackup>, 'restore' | 'backUp' | 'otherDevice'>
}

const API_PAGE = 'https://my.telegram.org'
const QUESTIONS = {
  phone: 'Telegram phone number, with country code',
  code: 'Sign-in code just sent to your Telegram app',
  password: 'Telegram two-step verification password',
}

export async function confirmCode(secret: vault.Secret, ask: Ask, say: (text: string) => void): Promise<void> {
  const code = vault.toCode(secret)
  say('')
  say(`RECOVERY CODE:  ${code}`)
  say('If you change PC or this one breaks, only this code opens the store again. If you lose it, nobody can recover your files.')
  say('Keep it in two places outside this PC, for example on paper and in a password manager.')
  say('Never send it to anyone: this code together with your Telegram account opens your files.')
  say('')
  while ((await ask('Once it is stored safely, type its last 4 characters')).toUpperCase() !== code.slice(-4)) say('That does not match, check the code you stored')
}

export async function enter({ ask, say, browse, catalog, telegram, secrets, backup }: Doors): Promise<void> {
  // 1. Sign in to Telegram
  const saved = await secrets.getItem('api')
  let api: { id: number; hash: string } | null = saved && JSON.parse(saved)
  if (!api) {
    say('Telegram requires every user to have their own API_ID and API_HASH. You only do this once:')
    say(`  1. Your browser opens ${API_PAGE}. Enter your phone number, then the code Telegram sends to your app.`)
    say('  2. Choose API development tools. Any App title and Short name will do. Click Create application.')
    say('  3. Copy App api_id and App api_hash into this window. Never share them.')
    browse(API_PAGE)
  }
  for (;;) {
    if (!api) {
      const id = await ask('API_ID')
      const hash = (await ask('API_HASH', true)).trim()
      if (!/^\d{1,9}$/.test(id) || !/^[0-9a-f]{32}$/i.test(hash)) {
        say('API_ID is a number and API_HASH has 32 characters')
        continue
      }
      api = { id: Number(id), hash }
    }
    try {
      await telegram.start(api.id, api.hash, (question, error) => {
        if (error) say(error)
        return ask(QUESTIONS[question], question === 'password')
      })
      break
    } catch (error) {
      if (!telegram.isWrongApi(error)) throw new Error(telegram.explain(error))
      say(telegram.explain(error))
      api = null
    }
  }
  if (JSON.stringify(api) !== saved) await secrets.setItem('api', JSON.stringify(api))

  // 2. This PC already has the catalogue and the key
  const known = await secrets.getItem('master')
  const master = known === null ? null : Uint8Array.from(Buffer.from(known, 'base64'))
  const channel = catalog.get('channel')
  if (channel !== null && master && (await vault.checkOf(await vault.open(master))) === catalog.get('check')) {
    useMaster(await vault.open(master))
    await telegram.openChannel(Number(channel))
    const other = await backup.otherDevice()
    if (other === 'adopted') throw new Error('The store was just used on another PC. The latest catalogue has been fetched, please open ecloud again.')
    if (other === 'conflict') {
      throw new Error('The store was just used on another PC while this one still has changes that are not backed up. The drive stopped so that no file is lost, see README.md.')
    }
    return
  }

  // 3. Telegram already holds a store: rebuild it
  say('Looking for an existing store on Telegram...')
  const stores = await telegram.findStores()
  if (stores[0]) {
    say(`Found ${stores.length > 1 ? stores.length + ' stores, the latest' : 'a store'} backed up on ${stores[0].date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}. If you create a new store, the old one stays untouched on Telegram.`)
    for (let secret = master; ; secret = null) {
      if (!secret) {
        const code = await ask('Enter the recovery code to rebuild it, or press Enter to create a new store')
        if (!code) break
        secret = vault.readCode(code)
      }
      const key = secret && (await vault.open(secret))
      const check = key && (await vault.checkOf(key))
      const store = check && stores.find((one) => one.name === telegram.backupName(check))
      if (!store) {
        if (!master || secret !== master) say('That recovery code is not correct')
        continue
      }
      useMaster(key)
      await telegram.openChannel(store.channelId)
      await backup.restore(store.channelId, check)
      catalog.set('check', check)
      await secrets.setItem('master', Buffer.from(secret!).toString('base64'))
      say('The store has been rebuilt from its backup.')
      return
    }
  }

  // 4. Create a store. The key is saved only after the user confirms the code is stored.
  const secret = vault.newSecret()
  await confirmCode(secret, ask, say)
  const key = await vault.open(secret)
  useMaster(key)
  await secrets.setItem('master', Buffer.from(secret).toString('base64'))
  const id = await telegram.createChannel()
  catalog.load({ nodes: [], parts: [], channelId: id })
  catalog.set('backups', '[]')
  catalog.set('check', await vault.checkOf(key))
  await backup.backUp()
}
