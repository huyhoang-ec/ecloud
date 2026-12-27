// Tìm kiếm không cần gõ dấu, hiểu cả tên loại file, và xếp kết quả sát nhất lên đầu.
import { kindOf, sortByName, type Kind, type PlacedItem } from './item'

// 'Đà Lạt' thành 'da lat'
export function fold(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').trim()
}

// Gõ những chữ này thì hiểu là đang tìm theo loại.
const KIND_WORDS: [words: string, kinds: Kind[]][] = [
  ['thư mục,folder', ['folder']],
  ['ảnh,hình,hình ảnh,photo,image', ['image']],
  ['video,phim,clip', ['video']],
  ['nhạc,bài hát,audio', ['audio']],
  ['pdf', ['pdf']],
  ['word', ['word']],
  ['excel,bảng tính', ['excel']],
  ['powerpoint,slide,trình chiếu', ['slides']],
  ['văn bản', ['text', 'word']],
  ['tài liệu,document', ['pdf', 'word', 'excel', 'slides', 'text']],
  ['file nén,nén', ['archive']],
]
// Gõ đủ dấu hoặc không dấu đều được, nhưng 'nến' thì không phải là 'nén'.
const KIND_OF_WORD = new Map(KIND_WORDS.flatMap(([words, kinds]) =>
  words.split(',').flatMap((word) => [[word, kinds], [fold(word), kinds]] as const)))

interface Term {
  typed: string // đúng như đã gõ, chữ thường
  plain: string // đã bỏ dấu
  start: string // để so với đầu chữ
  kinds?: Kind[]
}

const spaced = (plain: string) => ` ${plain.replace(/[^\p{L}\p{N}]+/gu, ' ').trim()}`

function readTerms(text: string): Term[] {
  const words = text.toLowerCase().normalize('NFC').split(/\s+/).filter(Boolean)
  const terms: Term[] = []
  for (let i = 0; i < words.length; i++) {
    const pair = words.slice(i, i + 2).join(' ')
    const typed = i + 1 < words.length && KIND_OF_WORD.has(pair) ? pair : words[i]!
    if (typed === pair && i + 1 < words.length) i++
    const plain = fold(typed)
    terms.push({ typed, plain, start: spaced(plain), kinds: KIND_OF_WORD.get(typed) })
  }
  return terms
}

// Tên đã bỏ dấu được nhớ lại, để gõ tới đâu ra tới đó dù kho có hàng nghìn file.
interface Folded {
  exact: string
  plain: string
  start: string
}
const known = new Map<string, Folded>()
function folded(text: string): Folded {
  let found = known.get(text)
  if (!found) {
    if (known.size > 100_000) known.clear()
    const plain = fold(text)
    known.set(text, (found = { exact: text.toLowerCase(), plain, start: spaced(plain) }))
  }
  return found
}

// Số càng nhỏ càng sát với từ cần tìm. null là không khớp.
// strict: người dùng có gõ dấu, nên cái sai dấu phải xếp dưới hẳn.
function rank(item: PlacedItem, query: string, terms: Term[], strict: boolean): number | null {
  const name = folded(item.name)
  const path = folded(item.path.join(' '))
  const kind = kindOf(item)
  let own = false // có ít nhất một từ nói về chính mục này, không chỉ về thư mục chứa nó
  let byKind = false
  let byPath = false
  let inside = false // có từ chỉ khớp ở giữa một chữ: 'anh' trong 'doanh'
  let accents = true // cái nào khớp cả dấu được lên trước: gõ 'má' thì 'má' đứng trước 'ma'

  for (const { typed, plain, start, kinds } of terms) {
    if (kinds?.includes(kind)) {
      own = byKind = true
      continue
    }
    const inName = name.plain.includes(plain)
    if (!inName && !path.plain.includes(plain)) return null
    if (inName) own = true
    else byPath = true
    const where = inName ? name : path
    if (!where.start.includes(start)) inside = true
    if (!where.exact.includes(typed)) accents = false
  }
  if (!own) return null

  const penalty = accents ? 0 : strict ? 3 : 0.5
  if (name.plain === query || name.plain.replace(/\.[^.]+$/, '') === query) return penalty
  if (name.plain.startsWith(query)) return 1 + penalty
  if (inside) return 6 + penalty
  if (byPath) return 5 + penalty
  if (byKind) return 3 + penalty
  return (name.start.includes(spaced(query)) ? 2 : 4) + penalty
}

export function search(items: PlacedItem[], text: string): PlacedItem[] {
  const query = fold(text).replace(/\s+/g, ' ')
  const terms = readTerms(text)
  if (query === '' || terms.length === 0) return []
  const strict = terms.some((t) => t.typed !== t.plain)
  return items
    .flatMap((item) => {
      const score = rank(item, query, terms, strict)
      return score === null ? [] : [{ item, score }]
    })
    .sort((a, b) => a.score - b.score || sortByName(a.item, b.item))
    .map((found) => found.item)
}

// Những đoạn của tên khớp với chữ đang tìm, để tô màu: [từ, đến) theo từng cặp.
export function matches(name: string, text: string): [number, number][] {
  // Bỏ dấu từng chữ và nhớ nó nằm ở đâu trong tên gốc.
  let plain = ''
  const at: number[] = []
  for (let i = 0; i < name.length; i++) {
    const bare = name[i]!.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd')
    for (const c of bare) {
      at.push(i)
      plain += c
    }
  }
  const find = (word: string): [number, number][] => {
    if (word === '') return []
    let i = plain.indexOf(word)
    while (i > 0 && /[\p{L}\p{N}]/u.test(plain[i - 1]!)) i = plain.indexOf(word, i + 1) // ưu tiên chỗ bắt đầu một chữ
    if (i < 0) i = plain.indexOf(word)
    return i < 0 ? [] : [[at[i]!, at[i + word.length] ?? name.length]]
  }
  const whole = find(fold(text).replace(/\s+/g, ' '))
  if (whole.length > 0) return whole

  const joined: [number, number][] = []
  for (const [from, to] of readTerms(text).flatMap((t) => find(t.plain)).sort((a, b) => a[0] - b[0])) {
    const before = joined.at(-1)
    if (before && name.slice(before[1], from).trim() === '') before[1] = Math.max(before[1], to) // liền nhau thì tô một mảng
    else joined.push([from, to])
  }
  return joined
}
