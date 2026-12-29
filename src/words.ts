// Everything the ecloud window says, in each language. Rare technical errors stay in English.
const en = {
  locale: undefined as string | undefined, // dates follow Windows
  hidden: ' (typing stays hidden): ',
  signInNeeded: 'Sign-in needed: open ecloud.cmd',

  couldNotStart: 'Could not start:',
  letterInUse: (letter: string) => `Drive ${letter} is in use. ecloud may already be open; if not, pick another letter as shown in .env.example`,
  noLetter: 'Every drive letter is taken',
  willRetry: 'Error, will retry: ',
  saved: 'Saved to the store: ',
  ready: (letter: string) => `Drive ${letter} is ready. Closing this window turns it off.`,
  readyHint: 'A file you copy in is only safe once "Saved to the store" appears. If you close too early, sending resumes next time.',
  noRclone: 'could not run rclone',
  rcloneStopped: (code: number | null, log: string) => `rclone stopped (code ${code}), see ${log}`,
  noDrive: (letter: string, log: string) => `Drive ${letter} did not appear, see ${log}`,

  programsNeeded: (names: string) => `These free programs are needed: ${names}. Install them with winget? If Windows asks for permission, choose Yes. (y/n)`,
  programsRefused: 'The drive cannot run without them',
  notInstalled: (id: string, page: string) => `Could not install ${id}. Install it from ${page}, then open ecloud again.`,

  apiSteps: (page: string) => [
    'Telegram requires every user to have their own API_ID and API_HASH. You only do this once:',
    `  1. Your browser opens ${page}. Enter your phone number, then the code Telegram sends to your app.`,
    '  2. Choose API development tools. Any App title and Short name will do. Click Create application.',
    '  3. Copy App api_id and App api_hash into this window. Never share them.',
  ],
  apiShape: 'API_ID is a number and API_HASH has 32 characters',
  phone: 'Telegram phone number, with country code',
  code: 'Sign-in code just sent to your Telegram app',
  password: 'Telegram two-step verification password',
  wrongCode: 'Wrong code',
  wrongPassword: 'Wrong password',
  wrongPhone: 'That phone number is not valid',
  codeExpired: 'The code has expired, please start again',
  wrongApi: 'API_ID or API_HASH is not correct',
  mustWait: (minutes: number) => `Telegram asks to wait ${minutes} min before trying again`,
  failed: (label: string, times: number, why: string) => `${label} failed after ${times} retries: ${why}`,
  sending: 'Sending to Telegram',
  reading: 'Reading from Telegram',
  noAnswer: 'Telegram is not responding',
  noAccess: 'This Telegram account has no access to the channel that holds the store',
  secretsLocked: 'Windows could not lock or unlock the saved sign-in',

  recoveryCode: 'RECOVERY CODE:  ',
  codeAdvice: [
    'If you change PC or this one breaks, only this code opens the store again. If you lose it, nobody can recover your files.',
    'Keep it in two places outside this PC, for example on paper and in a password manager.',
    'Never send it to anyone: this code together with your Telegram account opens your files.',
  ],
  confirmCode: 'Once it is stored safely, type its last 4 characters',
  confirmAgain: 'That does not match, check the code you stored',
  noStore: 'There is no store on this PC yet.',
  looking: 'Looking for an existing store on Telegram...',
  found: (count: number, date: string) =>
    `Found ${count > 1 ? count + ' stores, the latest' : 'a store'} backed up on ${date}. If you create a new store, the old one stays untouched on Telegram.`,
  enterCode: 'Enter the recovery code to rebuild it, or press Enter to create a new store',
  wrongRecovery: 'That recovery code is not correct',
  rebuilt: 'The store has been rebuilt from its backup.',
  adopted: 'The store was just used on another PC. The latest catalogue has been fetched, please open ecloud again.',
  conflict: 'The store was just used on another PC while this one still has changes that are not backed up. The drive stopped so that no file is lost, see README.md.',
  backupFailed: 'Could not back up the catalogue, will retry: ',

  safer: 'To keep your store safer (see "Keep your store safe" in README.md):',
  twoStep: 'Turn on two-step verification: Telegram > Settings > Privacy and Security > Two-Step Verification.',
  spareAdmin: 'Make another Telegram account of your own an admin of the store channel. If this account is ever blocked, that one still gets in.',

  closeFirst: 'Close the ecloud window first',
  notDeleted: (id: number) => 'Nothing deleted has the number ' + id,
  broughtBack: (count: number) => `Items brought back: ${count}. Open ecloud to see them.`,
  folder: '[folder]',
  nothingDeleted: 'Nothing has been deleted.',
}

const vi: typeof en = {
  locale: 'vi-VN',
  hidden: ' (gõ sẽ không hiện chữ): ',
  signInNeeded: 'Cần đăng nhập: hãy mở bằng ecloud.cmd',

  couldNotStart: 'Không chạy được:',
  letterInUse: (letter) => `Ổ ${letter} đang được dùng, có thể ecloud đã mở sẵn. Nếu không phải, hãy chọn chữ khác theo .env.example`,
  noLetter: 'Máy đã dùng hết chữ cái ổ đĩa',
  willRetry: 'Lỗi, sẽ thử lại: ',
  saved: 'Đã lưu lên kho: ',
  ready: (letter) => `Ổ ${letter} đã sẵn sàng. Đóng cửa sổ này là tắt ổ.`,
  readyHint: 'File vừa chép vào chỉ an toàn khi có dòng "Đã lưu lên kho". Lỡ đóng sớm thì lần mở sau sẽ gửi tiếp.',
  noRclone: 'không chạy được rclone',
  rcloneStopped: (code, log) => `rclone đã dừng (mã ${code}), xem ${log}`,
  noDrive: (letter, log) => `Ổ ${letter} không hiện lên, xem ${log}`,

  programsNeeded: (names) => `Cần cài thêm phần mềm miễn phí: ${names}. Cài bằng winget? Windows có thể hỏi quyền, hãy bấm Yes. (y/n)`,
  programsRefused: 'Chưa cài nên chưa chạy được ổ đĩa',
  notInstalled: (id, page) => `Không cài được ${id}. Hãy cài từ ${page} rồi mở lại ecloud.`,

  apiSteps: (page) => [
    'Telegram yêu cầu mỗi người dùng cặp API_ID và API_HASH của riêng mình. Chỉ phải làm một lần:',
    `  1. Trình duyệt sẽ mở ${page}. Nhập số điện thoại, rồi nhập mã mà Telegram gửi vào ứng dụng.`,
    '  2. Chọn API development tools. App title và Short name gõ tên gì cũng được, không dấu. Bấm Create application.',
    '  3. Chép App api_id và App api_hash vào đây. Đừng đưa hai thứ này cho ai.',
  ],
  apiShape: 'API_ID là một dãy số, API_HASH gồm 32 ký tự',
  phone: 'Số điện thoại Telegram',
  code: 'Mã đăng nhập vừa gửi vào ứng dụng Telegram',
  password: 'Mật khẩu hai lớp của Telegram',
  wrongCode: 'Mã chưa đúng',
  wrongPassword: 'Mật khẩu chưa đúng',
  wrongPhone: 'Số điện thoại chưa đúng',
  codeExpired: 'Mã đã hết hạn, hãy làm lại',
  wrongApi: 'API_ID hoặc API_HASH chưa đúng',
  mustWait: (minutes) => `Telegram bắt chờ ${minutes} phút rồi mới cho thử lại`,
  failed: (label, times, why) => `${label} thất bại sau ${times} lần thử lại: ${why}`,
  sending: 'Gửi lên Telegram',
  reading: 'Đọc từ Telegram',
  noAnswer: 'Telegram không phản hồi',
  noAccess: 'Tài khoản Telegram này không có kênh chứa file của kho',
  secretsLocked: 'Windows không khoá hoặc mở được file ghi nhớ đăng nhập',

  recoveryCode: 'MÃ KHÔI PHỤC:  ',
  codeAdvice: [
    'Đổi máy hoặc hỏng máy thì chỉ mã này mở lại được kho. Mất mã là mất hết, không ai lấy lại được.',
    'Hãy chép vào hai nơi ngoài máy này, ví dụ ghi ra giấy và lưu trong trình quản lý mật khẩu.',
    'Đừng gửi mã cho ai: ai có cả mã này lẫn tài khoản Telegram của bạn thì mở được file.',
  ],
  confirmCode: 'Cất mã xong, gõ lại 4 ký tự cuối để xác nhận',
  confirmAgain: 'Chưa đúng, hãy xem lại mã vừa cất',
  noStore: 'Máy này chưa có kho nào.',
  looking: 'Đang tìm kho cũ trên Telegram...',
  found: (count, date) => `Tìm thấy ${count > 1 ? count + ' kho, kho mới nhất' : 'kho'} sao lưu lúc ${date}. Nếu lập kho mới, kho cũ vẫn nằm yên trong Telegram.`,
  enterCode: 'Nhập mã khôi phục để dựng lại, hoặc bấm Enter để lập kho mới',
  wrongRecovery: 'Mã khôi phục chưa đúng',
  rebuilt: 'Đã dựng lại kho từ bản sao lưu.',
  adopted: 'Kho vừa được dùng trên máy khác. Đã lấy sổ mới nhất về, hãy mở lại ecloud.',
  conflict: 'Kho vừa được dùng trên máy khác, trong khi máy này còn thay đổi chưa sao lưu. Ổ đã dừng để không mất file nào, hãy xem README.vi.md.',
  backupFailed: 'Chưa sao lưu được sổ, sẽ thử lại: ',

  safer: 'Nên làm để kho an toàn hơn (xem README.vi.md, mục Giữ kho an toàn):',
  twoStep: 'Bật mật khẩu hai lớp: Telegram > Cài đặt > Quyền riêng tư và Bảo mật > Xác minh hai bước.',
  spareAdmin: 'Thêm một tài khoản Telegram khác của chính bạn làm quản trị viên kênh chứa kho. Tài khoản này bị khoá thì còn tài khoản kia để vào.',

  closeFirst: 'Hãy đóng cửa sổ ecloud trước',
  notDeleted: (id) => 'Không có thứ nào đã xoá mang số ' + id,
  broughtBack: (count) => `Đã lấy lại ${count} mục. Mở ecloud để xem.`,
  folder: '[thư mục]',
  nothingDeleted: 'Chưa có gì bị xoá.',
}

const languages = { en, vi }
export type Language = keyof typeof languages

export let t = en
export function speak(language: string | null): void {
  t = languages[language as Language] ?? en
}
