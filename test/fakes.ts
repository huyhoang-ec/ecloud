// A fake Telegram in memory. Encryption and the catalogue are the real ones.
import type { BackupTelegram } from '../src/backup.ts'
import { seal, type Purpose } from '../src/crypto.ts'
import type { Doors } from '../src/gate.ts'
import type { Remote } from '../src/store.ts'

export const API = '0123456789abcdef0123456789abcdef'

export function fakeTelegram() {
  const messages = new Map<number, { channel: number; name: string; data: Uint8Array; date: Date }>()
  const state = {
    messages,
    titles: new Map<number, string>(),
    fetched: 0, // bytes fetched
    sent: 0, // parts sent
    sendLimit: Infinity, // the connection drops after this many parts
    broken: 0, // how many of the next reads will fail
  }
  let next = 1
  const session = () => {
    let channel = 0
    const backups = (id: number) =>
      [...messages].reverse().filter(([, m]) => m.channel === id && m.name.startsWith('ecloud-backup-'))
        .map(([messageId, m]) => ({ id: messageId, name: m.name, date: m.date }))
    const telegram: BackupTelegram & Doors['telegram'] & Remote = {
      async start(_id, hash, ask) {
        if (hash !== API) throw Object.assign(new Error('API_ID_INVALID'), { text: 'API_ID_INVALID' })
        await ask('phone', '')
      },
      isWrongApi: (error) => (error as { text?: string }).text === 'API_ID_INVALID',
      explain: (error) => (error as Error).message,
      backupName: (check) => `ecloud-backup-${check}.bin`,
      async createChannel() {
        channel = state.titles.size + 1
        state.titles.set(channel, 'ecloud storage')
        return channel
      },
      openChannel: async (id) => { channel = id },
      async findStores() {
        const found = [...state.titles.keys()].flatMap((id) => backups(id).slice(0, 1).map((b) => ({ ...b, channelId: id })))
        return found.sort((a, b) => b.id - a.id)
      },
      async *backupsIn(id) { yield* backups(id) },
      async send(data: Uint8Array<ArrayBuffer>, purpose: Purpose = 'part', name: string = 'x.bin') {
        if (purpose === 'part' && state.sent >= state.sendLimit) throw new Error('connection lost')
        if (purpose === 'part') state.sent++
        const out: Uint8Array[] = []
        for await (const piece of seal((async function* () { yield data })(), data.length, purpose)) out.push(piece)
        messages.set(next, { channel, name, data: Buffer.concat(out), date: new Date() })
        return { messageId: next++, hash: '' }
      },
      readWhole: async (id) => messages.get(id)!.data,
      removeMessages: async (ids) => ids.forEach((id) => messages.delete(id)),
      stillThere: async (id) => messages.has(id),
      range: (id) => async (offset, limit) => {
        if (state.broken > 0) {
          state.broken--
          throw new Error('connection lost')
        }
        const data = messages.get(id)!.data.subarray(offset, offset + limit)
        state.fetched += data.length
        return data
      },
    }
    return telegram
  }
  return { state, session }
}

export function fakeSecrets() {
  const values = new Map<string, string>()
  return { getItem: async (key: string) => values.get(key) ?? null, setItem: async (key: string, value: string) => void values.set(key, value) }
}
