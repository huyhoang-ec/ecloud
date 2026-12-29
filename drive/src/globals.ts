// Code dùng chung với trang web cần hai thứ chỉ trình duyệt mới có. Phải được nạp trước tiên.
Object.defineProperty(navigator, 'onLine', { value: true }) // mất mạng thì rclone tự thử lại sau
globalThis.addEventListener ??= () => {}
