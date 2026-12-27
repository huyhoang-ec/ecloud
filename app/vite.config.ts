import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type Plugin } from 'vite'

const ROOT = '..' // .env nằm ở thư mục gốc của dự án

// Trang chỉ được kết nối tới Supabase của chính kho này và tới Telegram.
// Lỡ có mã lạ lọt vào thì nó cũng khó gửi phiên Telegram đi nơi khác.
function lockdown(supabaseUrl: string): Plugin {
  const policy = [
    "default-src 'none'",
    "script-src 'self' 'wasm-unsafe-eval'", // wasm: phần mã hoá của Telegram
    "style-src 'self'",
    "img-src 'self' blob: data:",
    "font-src 'self'", // phông chữ nằm sẵn trong trang, không tải từ nơi khác
    "media-src 'self' blob:", // video: phát từ kho, và lấy khung hình của file sắp gửi
    "frame-src blob:", // PDF: khung xem của chính trình duyệt, dữ liệu do trang này giải mã
    "worker-src 'self'",
    `connect-src 'self' ${supabaseUrl} wss://*.web.telegram.org`,
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ')
  return {
    name: 'lockdown',
    apply: 'build',
    transformIndexHtml: () => [
      { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: policy }, injectTo: 'head-prepend' },
    ],
  }
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), lockdown(loadEnv(mode, ROOT).VITE_SUPABASE_URL ?? '')],
  envDir: ROOT,
  optimizeDeps: { exclude: ['@mtcute/wasm'] },
}))
