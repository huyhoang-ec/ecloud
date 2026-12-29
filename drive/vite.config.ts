import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'

// Ổ đĩa dùng lại code của trang web. Hai thư viện dưới đây được đổi sang bản chạy ngoài trình duyệt,
// nên không phải sửa gì trong app/.
const REPLACED = ['@mtcute/web', '@supabase/supabase-js']
const clients = fileURLToPath(new URL('./src/clients.ts', import.meta.url))

const outsideBrowser: Plugin = {
  name: 'outside-browser',
  enforce: 'pre',
  resolveId: (source, importer) =>
    REPLACED.includes(source) && importer?.replaceAll('\\', '/').includes('/app/src/') ? clients : null,
}

export default defineConfig({ plugins: [outsideBrowser], envDir: '..', build: { target: 'node24' } })
