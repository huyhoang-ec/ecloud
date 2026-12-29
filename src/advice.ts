// Nhắc những việc giữ kho an toàn mà người dùng chưa làm. Làm xong thì tự hết nhắc.
export interface Safety {
  twoStep: boolean // Telegram đã bật mật khẩu hai lớp
  spareAdmin: boolean // kho còn một tài khoản khác làm quản trị viên
}

export function advice({ twoStep, spareAdmin }: Safety): string[] {
  const lines: string[] = []
  if (!twoStep) lines.push('Bật mật khẩu hai lớp: Telegram > Cài đặt > Quyền riêng tư và Bảo mật > Xác minh hai bước.')
  if (!spareAdmin) lines.push('Thêm một tài khoản Telegram khác của chính bạn làm quản trị viên kênh chứa kho. Tài khoản này bị khoá thì còn tài khoản kia để vào.')
  return lines.length > 0 ? ['', 'Nên làm để kho an toàn hơn (xem README.md, mục Giữ kho an toàn):', ...lines.map((line) => '  - ' + line)] : []
}
