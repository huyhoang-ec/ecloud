// The way into the store: sign in to Telegram, create a store, or rebuild one from its recovery code.
import type { Ask } from './ask.ts'
import type { openBackup } from './backup.ts'
import type { Catalog } from './catalog.ts'
import { useMaster } from './crypto.ts'
import type * as telegramModule from './telegram.ts'
import * as vault from './vault.ts'
import { t } from './words.ts'

export interface Doors {
  ask: Ask
  say(text: string): void
  browse(url: string): void // open a web page
  catalog: Catalog
  telegram: Pick<typeof telegramModule, 'start' | 'isWrongApi' | 'explain' | 'findStores' | 'openChannel' | 'createChannel' | 'backupName'>
  secrets: { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<void> }
  backup: Pick<ReturnType<typeof openBackup>, 'restore' | 'backUp' | 'otherDevice'>
  viewing?: boolean // only look: never create a store, and simply go on with the newest catalogue
}

const API_PAGE = 'https://my.telegram.org'

export async function confirmCode(secret: vault.Secret, ask: Ask, say: (text: string) => void): Promise<void> {
  const code = vault.toCode(secret)
  say('')
  say(t.recoveryCode + code)
  t.codeAdvice.forEach(say)
  say('')
  while ((await ask(t.confirmCode)).toUpperCase() !== code.slice(-4)) say(t.confirmAgain)
}

export async function enter({ ask, say, browse, catalog, telegram, secrets, backup, viewing = false }: Doors): Promise<void> {
  // 1. Sign in to Telegram
  const saved = await secrets.getItem('api')
  let api: { id: number; hash: string } | null = saved && JSON.parse(saved)
  if (!api) {
    t.apiSteps(API_PAGE).forEach(say)
    browse(API_PAGE)
  }
  for (;;) {
    if (!api) {
      const id = await ask('API_ID')
      const hash = (await ask('API_HASH', true)).trim()
      if (!/^\d{1,9}$/.test(id) || !/^[0-9a-f]{32}$/i.test(hash)) {
        say(t.apiShape)
        continue
      }
      api = { id: Number(id), hash }
    }
    try {
      await telegram.start(api.id, api.hash, (question, error) => {
        if (error) say(error)
        return ask(t[question], question === 'password')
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
    if (other === 'adopted' && !viewing) throw new Error(t.adopted)
    if (other === 'conflict') {
      throw new Error(t.conflict)
    }
    return
  }

  // 3. Telegram already holds a store: rebuild it
  say(t.looking)
  const stores = await telegram.findStores()
  if (stores[0]) {
    say(t.found(stores.length, stores[0].date.toLocaleString(t.locale, { dateStyle: 'medium', timeStyle: 'short' })))
    if (!viewing) say(t.oldStays)
    for (let secret = master; ; secret = null) {
      if (!secret) {
        const code = await ask(viewing ? t.enterCodeOnly : t.enterCode)
        if (!code && !viewing) break
        secret = vault.readCode(code)
      }
      const key = secret && (await vault.open(secret))
      const check = key && (await vault.checkOf(key))
      const store = check && stores.find((one) => one.name === telegram.backupName(check))
      if (!store) {
        if (!master || secret !== master) say(t.wrongRecovery)
        continue
      }
      useMaster(key)
      await telegram.openChannel(store.channelId)
      await backup.restore(store.channelId, check)
      catalog.set('check', check)
      await secrets.setItem('master', Buffer.from(secret!).toString('base64'))
      say(t.rebuilt)
      return
    }
  }

  if (viewing) throw new Error(t.createOnWindows)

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
