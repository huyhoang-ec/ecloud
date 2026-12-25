// Cửa vào kho: đăng nhập web, nhập API_ID lần đầu, đăng nhập Telegram, rồi mở kho.
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import * as catalog from './catalog'
import * as telegram from './telegram'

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
  error: string
}

type Ask = (form: Form) => Promise<Record<string, string>>

const LOGIN = {
  title: 'edrive',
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

  // 4. Mở kênh chứa file
  await telegram.openChannel(settings.channelId, catalog.saveChannel)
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
    </form>
  )
}

// Rời khỏi thiết bị này: xoá phiên Telegram trước, vì đó là thứ nguy hiểm nhất nếu để lại.
export async function leave(): Promise<void> {
  await telegram.logOut()
  await catalog.signOut().catch(() => {})
  const { clearThumbs } = await import('./thumbs')
  await clearThumbs()
  location.href = '/'
}
