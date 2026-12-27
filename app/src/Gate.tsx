// Cửa vào kho: đăng nhập web, nhập API_ID lần đầu, đăng nhập Telegram, mở khoá mã hoá, rồi mở kho.
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { backupName, requestBackup, restore } from './backup'
import * as catalog from './catalog'
import { useMaster } from './crypto'
import * as telegram from './telegram'
import { clearThumbs } from './thumbs'
import { forgetSearches } from './SearchBar'
import { forgetAll } from './unfinished'
import * as vault from './vault'

interface Field {
  name: string
  label: string
  type?: string
  autoComplete?: string
}

interface Form {
  title: string
  note?: ReactNode
  fields: Field[]
  action: string
  other?: string // nút phụ, bấm thì trả về { other: 'yes' }
  error: string
}

type Ask = (form: Form) => Promise<Record<string, string>>

const LOGIN = {
  title: 'ecloud',
  action: 'Đăng nhập',
  fields: [
    { name: 'email', label: 'Email', type: 'email', autoComplete: 'username' },
    { name: 'password', label: 'Mật khẩu', type: 'password', autoComplete: 'current-password' },
  ],
}

const SETTINGS = {
  title: 'Cài đặt lần đầu',
  action: 'Lưu',
  note: (
    <>
      Lấy hai giá trị này ở <a href="https://my.telegram.org" target="_blank" rel="noreferrer">my.telegram.org</a>,
      mục API development tools. Chỉ cần nhập một lần.
    </>
  ),
  fields: [
    { name: 'apiId', label: 'API_ID', autoComplete: 'off' },
    { name: 'apiHash', label: 'API_HASH', type: 'password', autoComplete: 'off' },
  ],
}

const TELEGRAM: Record<telegram.Question, Omit<Form, 'error'>> = {
  phone: {
    title: 'Đăng nhập Telegram',
    note: 'Mỗi thiết bị chỉ cần làm một lần.',
    action: 'Gửi mã',
    fields: [{ name: 'answer', label: 'Số điện thoại', type: 'tel', autoComplete: 'tel' }],
  },
  code: {
    title: 'Nhập mã đăng nhập',
    note: 'Mã được gửi vào ứng dụng Telegram của bạn.',
    action: 'Tiếp tục',
    fields: [{ name: 'answer', label: 'Mã đăng nhập', autoComplete: 'one-time-code' }],
  },
  password: {
    title: 'Xác minh hai lớp',
    note: 'Đây là mật khẩu hai lớp của Telegram, không phải mật khẩu vào kho.',
    action: 'Tiếp tục',
    fields: [{ name: 'answer', label: 'Mật khẩu 2 lớp', type: 'password', autoComplete: 'off' }],
  },
}

const MIN_PASSWORD = 12

const NEW_PASSWORD = {
  title: 'Đặt mật khẩu mã hoá',
  note: `Dùng để khoá nội dung file. Ít nhất ${MIN_PASSWORD} ký tự, và khác mật khẩu đăng nhập kho.`,
  action: 'Tiếp tục',
  fields: [
    { name: 'password', label: 'Mật khẩu mã hoá', type: 'password', autoComplete: 'off' },
    { name: 'again', label: 'Mật khẩu mã hoá, gõ lại', type: 'password', autoComplete: 'off' },
  ],
}

const UNLOCK = {
  title: 'Mở khoá kho',
  note: 'Mỗi thiết bị chỉ cần nhập một lần.',
  action: 'Mở khoá',
  other: 'Quên mật khẩu mã hoá',
  fields: [{ name: 'password', label: 'Mật khẩu mã hoá', type: 'password', autoComplete: 'off' }],
}

const RECOVER = {
  title: 'Dùng mã khôi phục',
  note: 'Nhập 32 ký tự bạn đã cất, sau đó đặt mật khẩu mã hoá mới.',
  action: 'Tiếp tục',
  other: 'Quay lại',
  fields: [{ name: 'code', label: 'Mã khôi phục', autoComplete: 'off' }],
}

const showCode = (code: string) => ({
  title: 'Cất mã khôi phục',
  note: (
    <>
      Quên mật khẩu mã hoá thì chỉ còn mã này cứu được file. Mất cả hai là mất hết, không ai lấy lại được.
      Ai có mã này cũng mở được file, nên hãy in ra hoặc chép vào chỗ kín.
      <output className="code">{code}</output>
      <button type="button" className="plain" onClick={() => void navigator.clipboard.writeText(code)}>Chép mã</button>
    </>
  ),
  action: 'Tôi đã cất mã',
  fields: [{ name: 'last', label: 'Gõ lại 4 ký tự cuối để xác nhận', autoComplete: 'off' }],
})

async function askNewPassword(ask: Ask): Promise<string> {
  for (let error = ''; ; ) {
    const { password, again } = await ask({ ...NEW_PASSWORD, error })
    if (password!.length < MIN_PASSWORD) error = `Mật khẩu cần ít nhất ${MIN_PASSWORD} ký tự`
    else if (password !== again) error = 'Hai lần gõ không giống nhau'
    else return password!
  }
}

// Trả về chìa chính của kho. onNewPassword: gọi khi vừa đổi mật khẩu bằng mã khôi phục.
async function openVault(ask: Ask, saved: vault.Vault | null, onNewPassword: () => void): Promise<CryptoKey> {
  if (!saved) {
    // Lần đầu: chỉ lưu két sau khi người dùng xác nhận đã cất mã khôi phục.
    const password = await askNewPassword(ask)
    const secret = vault.newSecret()
    const code = vault.toCode(secret)
    for (let error = ''; ; error = 'Chưa đúng, hãy xem lại mã vừa cất') {
      const { last } = await ask({ ...showCode(code), error })
      if (last!.toUpperCase() === code.slice(-4)) break
    }
    await catalog.saveVault(await vault.lock(secret, password), null)
    return vault.open(secret)
  }

  const known = await vault.remembered(saved)
  if (known) return known

  for (let error = ''; ; ) {
    const answer = await ask({ ...UNLOCK, error })
    error = 'Mật khẩu mã hoá chưa đúng'
    if (!answer.other) {
      const key = await vault.unlock(saved, answer.password!)
      if (key) return key
      continue
    }
    for (let codeError = ''; ; codeError = 'Mã khôi phục chưa đúng') {
      const { code, other } = await ask({ ...RECOVER, error: codeError })
      if (other) break
      const secret = await vault.recover(saved, code!)
      if (!secret) continue
      await catalog.saveVault(await vault.lock(secret, await askNewPassword(ask)), saved)
      onNewPassword()
      return vault.open(secret)
    }
    error = ''
  }
}

const foundStore = (date: Date) => ({
  title: 'Tìm thấy kho cũ',
  note: `Telegram có bản sao lưu sổ lúc ${date.toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })}. Nhập mã khôi phục để dựng lại kho. Nếu tạo kho mới, kho cũ vẫn nằm yên trong Telegram.`,
  action: 'Khôi phục',
  other: 'Tạo kho mới',
  fields: [{ name: 'code', label: 'Mã khôi phục', autoComplete: 'off' }],
})

// Supabase còn trống nhưng Telegram đã có kho: hỏi xem có muốn dựng lại không.
async function offerRestore(ask: Ask): Promise<void> {
  const store = await telegram.findStore()
  if (!store) return
  for (let error = ''; ; error = 'Mã khôi phục chưa đúng') {
    const { code, other } = await ask({ ...foundStore(store.date), error })
    if (other) return
    const secret = vault.readCode(code!)
    if (!secret) continue
    const key = await vault.open(secret)
    const check = await vault.checkOf(key)
    if (backupName(check) !== store.name) continue
    useMaster(key)
    await restore(store.channelId, check)
    await vault.remember(key)
    return
  }
}

async function open(ask: Ask): Promise<void> {
  if (!catalog.configured) throw new Error('Thiếu VITE_SUPABASE_URL hoặc VITE_SUPABASE_KEY')

  // 1. Đăng nhập web
  for (let error = ''; !(await catalog.hasSession()); ) {
    const { email, password } = await ask({ ...LOGIN, error })
    error = await catalog.signIn(email!, password!).then(() => '', (e: Error) => e.message)
  }

  // 2. API_ID và API_HASH, rồi 3. đăng nhập Telegram
  let settings = await catalog.loadSettings()
  for (let error = ''; ; ) {
    if (!settings) {
      const { apiId, apiHash } = await ask({ ...SETTINGS, error })
      if (!/^\d{1,9}$/.test(apiId!) || !/^[0-9a-f]{32}$/i.test(apiHash!)) {
        error = 'API_ID là một dãy số, API_HASH gồm 32 ký tự'
        continue
      }
      await catalog.saveSettings(Number(apiId), apiHash!)
      settings = (await catalog.loadSettings())!
    }
    try {
      await telegram.start(settings.apiId, settings.apiHash, async (question, telegramError) =>
        (await ask({ ...TELEGRAM[question], error: telegramError })).answer!)
      break
    } catch (e) {
      if (!telegram.isWrongApi(e)) throw e
      error = telegram.explain(e)
      settings = null
    }
  }

  if (settings.channelId === null && !settings.vault) {
    await offerRestore(ask)
    settings = (await catalog.loadSettings())!
  }

  // 4. Mở kênh chứa file
  await telegram.openChannel(settings.channelId, catalog.saveChannel)

  // 5. Mở khoá mã hoá
  let newPassword = false
  const key = await openVault(ask, settings.vault, () => { newPassword = true })
  await vault.remember(key)
  useMaster(key)
  if (newPassword) void requestBackup() // để bản sao lưu không còn đòi mật khẩu cũ
}

export function Gate({ children }: { children: ReactNode }) {
  const [form, setForm] = useState<(Form & { answer: (values: Record<string, string>) => void }) | null>(null)
  const [state, setState] = useState<'opening' | 'ready' | { error: string }>('opening')
  const started = useRef(false)

  useEffect(() => {
    if (started.current) return
    started.current = true
    const ask: Ask = (next) =>
      new Promise((resolve) =>
        setForm({
          ...next,
          answer(values) {
            setForm(null)
            resolve(values)
          },
        }),
      )
    open(ask).then(() => setState('ready'), (e: Error) => setState({ error: telegram.explain(e) }))
  }, [])

  if (state === 'ready') return children

  return (
    <div className="login">
      <img src="/icon.svg" alt="" width="72" height="72" />
      {form ? (
        <QuestionForm key={form.title + form.error} form={form} />
      ) : state === 'opening' ? (
        <p role="status">Đang mở kho…</p>
      ) : (
        <>
          <p className="error" role="alert">{state.error}</p>
          <button className="primary" onClick={() => location.reload()}>Thử lại</button>
          <button className="plain" onClick={() => void leave()}>Đăng xuất</button>
        </>
      )}
    </div>
  )
}

function QuestionForm({ form }: { form: Form & { answer: (values: Record<string, string>) => void } }) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    // Mật khẩu giữ nguyên dấu cách, các ô khác thì bỏ dấu cách thừa.
    form.answer(Object.fromEntries(form.fields.map((f) => {
      const value = String(data.get(f.name))
      return [f.name, f.label.startsWith('Mật khẩu') ? value : value.trim()]
    })))
  }

  return (
    <form onSubmit={submit}>
      <h1>{form.title}</h1>
      {form.note && <p className="note">{form.note}</p>}
      {form.fields.map((f, i) => (
        <label key={f.name}>
          {f.label}
          <input name={f.name} type={f.type ?? 'text'} autoComplete={f.autoComplete} required autoFocus={i === 0} />
        </label>
      ))}
      <p className="error" role="alert">{form.error}</p>
      <button className="primary">{form.action}</button>
      {form.other && <button type="button" className="plain" onClick={() => form.answer({ other: 'yes' })}>{form.other}</button>}
    </form>
  )
}

// Rời khỏi thiết bị này: xoá phiên Telegram và chìa khoá trước, vì đó là hai thứ nguy hiểm nhất nếu để lại.
export async function leave(): Promise<void> {
  await telegram.logOut()
  await vault.forget()
  await catalog.signOut().catch(() => {})
  await clearThumbs()
  forgetSearches()
  await forgetAll().catch(() => {}) // danh sách gửi dở có tên file, không để lại trên thiết bị này
  location.href = '/'
}
