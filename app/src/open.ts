// Mở trọn một file trong bộ nhớ để xem ngay trong trang. Không ghi gì ra ổ đĩa.
import { download, memorySink } from './files'
import type { Item } from './item'

async function openBlob(item: Item, type: string, signal: AbortSignal): Promise<Blob> {
  let blob: Blob | undefined
  await download(item, memorySink(type, (done) => { blob = done }), undefined, signal)
  return blob!
}

export const PDF_LIMIT = 200_000_000
export const TEXT_LIMIT = 2_000_000

// Luôn khai là PDF, nên file giả đuôi .pdf cũng không thể chạy như một trang web.
export const openPdf = (item: Item, signal: AbortSignal) => openBlob(item, 'application/pdf', signal)

export async function openText(item: Item, signal: AbortSignal): Promise<string> {
  const bytes = new Uint8Array(await (await openBlob(item, 'text/plain', signal)).arrayBuffer())
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1258').decode(bytes) // file cũ, lưu trước thời Unicode
  }
}
