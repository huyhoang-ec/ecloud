// A file or folder in the catalogue.
export interface Item {
  id: number
  parentId: number // 0 is the top folder
  name: string
  kind: 'folder' | 'file'
  size: number
  encrypted: boolean // a few very old files were sent before encryption existed
  createdAt: number
  deletedAt: number | null // set once deleted, while the data stays on Telegram
}

// The nth copy of a name: 'photo.jpg', 'photo (1).jpg', 'photo (2).jpg'...
export function numbered(name: string, copy: number): string {
  if (copy === 0) return name
  const dot = name.lastIndexOf('.') > 0 ? name.lastIndexOf('.') : name.length
  return `${name.slice(0, dot)} (${copy})${name.slice(dot)}`
}

// The catalogue trims names, and Windows ignores upper and lower case.
export const clean = (name: string) => name.trim().normalize('NFC')
export const keyOf = (name: string) => clean(name).toLowerCase()
