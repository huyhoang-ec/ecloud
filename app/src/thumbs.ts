// Lấy ảnh thu nhỏ: có sẵn trong trình duyệt thì dùng, chưa có thì hỏi Telegram theo từng nhóm.
import { unsealSmall } from './crypto'
import { readSmall } from './telegram'

const CACHE = 'edrive-thumbs'
const urls = new Map<number, Promise<string>>()
let waiting = new Map<number, (data: Uint8Array | null) => void>()

function fetchSoon(messageId: number): Promise<Uint8Array | null> {
  return new Promise((resolve) => {
    if (waiting.size === 0) setTimeout(flush, 40)
    waiting.set(messageId, resolve)
  })
}

async function flush(): Promise<void> {
  const all = [...waiting]
  waiting = new Map()
  for (let i = 0; i < all.length; i += 100) {
    const group = new Map(all.slice(i, i + 100))
    await readSmall([...group.keys()], (id, data) => group.get(id)!(data)).catch(() => {})
    for (const resolve of group.values()) resolve(null) // cái nào chưa có kết quả thì coi như lỗi
  }
}

async function load(messageId: number): Promise<string> {
  const cache = await caches.open(CACHE)
  const key = `/thumb/${messageId}`
  const saved = await cache.match(key)
  if (saved) return URL.createObjectURL(await saved.blob())
  const data = await fetchSoon(messageId)
  if (!data) throw new Error('không lấy được ảnh thu nhỏ')
  const isPlain = data[0] === 0xff // ảnh JPEG gửi trước khi có mã hoá
  const blob = new Blob([isPlain ? new Uint8Array(data) : await unsealSmall(data)], { type: 'image/jpeg' })
  await cache.put(key, new Response(blob))
  return URL.createObjectURL(blob)
}

export function thumbUrl(messageId: number): Promise<string> {
  let url = urls.get(messageId)
  if (!url) {
    url = load(messageId)
    url.catch(() => urls.delete(messageId))
    urls.set(messageId, url)
  }
  return url
}

export const clearThumbs = () => caches.delete(CACHE)
