// Kéo thả file vào thư mục để chuyển chỗ.
import type { DragEvent } from 'react'

const TYPE = 'application/x-edrive'

export function startDrag(event: DragEvent, ids: number[]): void {
  event.dataTransfer.setData(TYPE, JSON.stringify(ids))
  event.dataTransfer.effectAllowed = 'move'
}

// Gắn vào bất kỳ thứ gì đại diện cho một thư mục.
export function dropProps(folderId: number, onMove: (ids: number[], folderId: number) => void) {
  const mine = (event: DragEvent) => event.dataTransfer.types.includes(TYPE)
  return {
    onDragOver(event: DragEvent) {
      if (!mine(event)) return
      event.preventDefault()
      event.currentTarget.classList.add('drop')
    },
    onDragLeave(event: DragEvent) {
      event.currentTarget.classList.remove('drop')
    },
    onDrop(event: DragEvent) {
      event.currentTarget.classList.remove('drop')
      if (!mine(event)) return
      event.preventDefault()
      const ids = JSON.parse(event.dataTransfer.getData(TYPE)) as number[]
      if (!ids.includes(folderId)) onMove(ids, folderId)
    },
  }
}

export const isFileDrag = (event: DragEvent) => event.dataTransfer.types.includes('Files')
