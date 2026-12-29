// Thay cho @mtcute/web và @supabase/supabase-js khi chạy ngoài trình duyệt (xem vite.config.ts).
import { join } from 'node:path'
import { TelegramClient as NodeClient, type TelegramClientOptions } from '@mtcute/node'
import { createClient as create } from '@supabase/supabase-js'
import { HOME, secrets } from './secrets'

export { InputMedia } from '@mtcute/node'

export class TelegramClient extends NodeClient {
  constructor(options: TelegramClientOptions & { storage: string }) {
    super({ ...options, storage: join(HOME, `${options.storage}.session`) })
  }
}

export const createClient = (url: string, key: string) => create(url, key, { auth: { storage: secrets } })
