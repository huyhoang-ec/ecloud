// Một file hoặc thư mục trong sổ.
export interface Item {
  id: number
  parentId: number // 0 là thư mục ngoài cùng
  name: string
  kind: 'folder' | 'file'
  size: number
  encrypted: boolean // vài file rất cũ được gửi trước khi có mã hoá
  createdAt: number
  deletedAt: number | null // có giá trị là đã xoá, nhưng dữ liệu vẫn còn trên Telegram
}

// Bản sao thứ mấy của một tên: 'anh.jpg', 'anh (1).jpg', 'anh (2).jpg'...
export function numbered(name: string, copy: number): string {
  if (copy === 0) return name
  const dot = name.lastIndexOf('.') > 0 ? name.lastIndexOf('.') : name.length
  return `${name.slice(0, dot)} (${copy})${name.slice(dot)}`
}

// Sổ bỏ khoảng trắng hai đầu tên, còn Windows không phân biệt hoa thường.
export const clean = (name: string) => name.trim().normalize('NFC')
export const keyOf = (name: string) => clean(name).toLowerCase()
