// Service Worker: đứng giữa trình phát video và trang.
// Trình phát xin một khúc của /media/..., nó hỏi trang. Trang lấy khúc đó từ Telegram, giải mã rồi đưa lại.
// Mọi địa chỉ khác đi thẳng ra mạng, không bị đụng tới.
addEventListener('install', () => skipWaiting())
addEventListener('activate', (event) => event.waitUntil(clients.claim()))
addEventListener('message', (event) => { if (event.data === 'claim') event.waitUntil(clients.claim()) })

addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (url.origin === location.origin && url.pathname.startsWith('/media/')) event.respondWith(answer(event, url.pathname))
})

async function answer(event, path) {
  const start = Number(event.request.headers.get('range')?.match(/^bytes=(\d+)-/)?.[1] ?? NaN)
  const page = await clients.get(event.clientId)
  if (!page || Number.isNaN(start)) return new Response(null, { status: 404 })

  const { port1, port2 } = new MessageChannel()
  const reply = await new Promise((done) => {
    port1.onmessage = (message) => done(message.data)
    page.postMessage({ path, start }, [port2])
  })
  port1.close()
  if (!reply) return new Response(null, { status: 404 })
  if (start >= reply.size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${reply.size}` } })
  return new Response(reply.data, {
    status: 206,
    headers: {
      'Content-Type': reply.type,
      'Content-Length': String(reply.data.byteLength),
      'Content-Range': `bytes ${start}-${start + reply.data.byteLength - 1}/${reply.size}`,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store', // không để lại bản đã giải mã trên ổ đĩa
    },
  })
}
