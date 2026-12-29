// Cổng nội bộ để rclone hỏi kho (chuẩn WebDAV, chỉ phần đọc). Chỉ nghe trên chính máy này,
// và phải có mã ngẫu nhiên của lần chạy này thì mới được trả lời.
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { Refused, type Entry, type Store } from './store'

const AFTERMATH = 30_000

const describe = (path: string[], { item, children }: Entry) => {
  const href = '/' + path.map(encodeURIComponent).join('/') + (children && path.length > 0 ? '/' : '')
  const kind = children
    ? '<D:resourcetype><D:collection/></D:resourcetype>'
    : `<D:resourcetype/><D:getcontentlength>${item!.size}</D:getcontentlength>`
  const date = new Date(item?.createdAt ?? 0).toUTCString()
  return `<D:response><D:href>${href}</D:href><D:propstat><D:prop>${kind}<D:getlastmodified>${date}</D:getlastmodified></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`
}

// 'bytes=5-9' thành [5, 10]. null là khoảng không hợp lệ.
export function parseRange(header: string | undefined, size: number): [number, number] | null {
  if (!header) return [0, size]
  const [, first, last] = /^bytes=(\d*)-(\d*)$/.exec(header) ?? []
  if (first === undefined || (!first && !last)) return null
  const from = first ? Number(first) : Math.max(0, size - Number(last))
  const to = first && last ? Math.min(size, Number(last) + 1) : size
  return from < to ? [from, to] : null
}

const pathOf = (url: string) => url.split('?')[0]!.split('/').filter(Boolean).map(decodeURIComponent)

export async function serve(store: Store, onError: (message: string) => void, onSaved: (name: string) => void = () => {}) {
  const token = randomBytes(32).toString('hex')
  const expected = Buffer.from(`Bearer ${token}`)

  // Gửi hỏng thì rclone xoá file ở đường dẫn đó để dọn. Nhưng ở đó vẫn là bản cũ còn tốt, nên bỏ qua lệnh xoá ấy.
  const failed = new Map<string, number>()

  const write = async (req: IncomingMessage, res: ServerResponse, path: string[]) => {
    const key = path.join('/')
    if (path.length === 0) return res.writeHead(403).end()
    if (req.method === 'PUT') {
      const size = Number(req.headers['content-length'] ?? NaN)
      if (!Number.isSafeInteger(size)) return res.writeHead(411).end()
      try {
        const item = await store.put(path, size, req)
        failed.delete(key)
        onSaved(path.at(-1)!)
        return res.writeHead(201, { ETag: `"${item.id}"` }).end()
      } catch (error) {
        failed.set(key, Date.now())
        throw error
      }
    }
    if (req.method === 'MKCOL') await store.makeFolder(path)
    else if (req.method === 'MOVE') {
      const to = pathOf(new URL(String(req.headers.destination), 'http://localhost').pathname)
      await store.move(path, to, req.headers.overwrite !== 'F')
    } else {
      const at = failed.get(key)
      failed.delete(key)
      if (at !== undefined && Date.now() - at < AFTERMATH) return res.writeHead(204).end()
      if (!(await store.exact(path))) return res.writeHead(404).end()
      await store.remove(path)
    }
    return res.writeHead(req.method === 'DELETE' ? 204 : 201).end()
  }

  const answer = async (req: IncomingMessage, res: ServerResponse) => {
    const given = Buffer.from(req.headers.authorization ?? '')
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return res.writeHead(401).end()
    if (req.method === 'OPTIONS') return res.writeHead(200, { DAV: '1', Allow: 'OPTIONS, PROPFIND, HEAD, GET, PUT, MKCOL, MOVE, DELETE' }).end()
    const path = pathOf(req.url!)
    if (['PUT', 'MKCOL', 'MOVE', 'DELETE'].includes(req.method!)) return write(req, res, path)
    if (!['PROPFIND', 'HEAD', 'GET'].includes(req.method!)) return res.writeHead(405).end()

    const entry = await store.exact(path)
    if (!entry) return res.writeHead(404).end()

    if (req.method === 'PROPFIND') {
      const inside = req.headers.depth === '0' ? [] : [...(entry.children?.values() ?? [])]
      const list = [describe(path, entry), ...inside.map((child) => describe([...path, child.name], child))]
      res.writeHead(207, { 'Content-Type': 'application/xml; charset=utf-8' })
      return res.end(`<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">${list.join('')}</D:multistatus>`)
    }

    const { item } = entry
    if (!item || entry.children) return res.writeHead(405).end()
    const range = item.size === 0 ? ([0, 0] as const) : parseRange(req.headers.range, item.size)
    if (!range) return res.writeHead(416, { 'Content-Range': `bytes */${item.size}` }).end()
    const [from, to] = range
    const headers: Record<string, string | number> = {
      'Accept-Ranges': 'bytes',
      'Content-Length': to - from,
      'Content-Type': 'application/octet-stream',
      'Last-Modified': new Date(item.createdAt).toUTCString(),
      ETag: `"${item.id}"`,
    }
    const partial = Boolean(req.headers.range) && item.size > 0
    if (partial) headers['Content-Range'] = `bytes ${from}-${to - 1}/${item.size}`
    if (req.method === 'HEAD') return res.writeHead(200, { ...headers, 'Content-Length': item.size }).end()

    // Lấy được khúc đầu rồi mới trả lời, để lỗi thì báo lỗi hẳn hoi chứ không đứt giữa chừng.
    const data = store.read(item, from, to)
    const first = await data.next()
    res.writeHead(partial ? 206 : 200, headers)
    await pipeline(Readable.from((async function* () {
      if (!first.done) yield first.value
      yield* data
    })(), { objectMode: false, highWaterMark: 1 }), res)
  }

  const server = createServer((req, res) => {
    answer(req, res).catch((error: Error & { code?: string }) => {
      if (error instanceof Refused && !res.headersSent) return res.writeHead(error.status).end()
      if (error.code !== 'ERR_STREAM_PREMATURE_CLOSE') onError(error.message) // rclone tự ngắt khi đã đủ thì không phải lỗi
      if (res.headersSent) res.destroy()
      else res.writeHead(503).end()
    })
  })
  server.requestTimeout = 0 // gửi file lớn có thể mất hàng giờ
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, token, close: () => server.close() }
}
