import { useLayoutEffect, useRef, type KeyboardEvent } from 'react'

export interface Choice {
  label: string
  keys?: string // phím tắt, chỉ để hiện cho biết
  run: () => void
}

// Menu hiện ngay tại chỗ bấm. Dùng thẻ dialog nên có sẵn: phím Esc, giữ con trỏ bên trong, và nằm trên mọi thứ khác.
export function Menu({ x, y, label, choices, onClose }: {
  x: number
  y: number
  label: string
  choices: (Choice | null)[] // null là một vạch ngăn
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)

  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    // Sát mép phải hoặc mép dưới thì lùi vào cho khỏi bị cắt.
    el.style.left = `${Math.max(8, Math.min(x, innerWidth - el.offsetWidth - 8))}px`
    el.style.top = `${Math.max(8, Math.min(y, innerHeight - el.offsetHeight - 8))}px`
  }, [])

  function key(event: KeyboardEvent) {
    const buttons = [...dialog.current!.querySelectorAll('button')]
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }[event.key]
    if (to === undefined) return
    event.preventDefault()
    buttons.at(to % buttons.length)!.focus()
  }

  return (
    <dialog
      className="menu"
      ref={dialog}
      aria-label={label}
      onClose={onClose}
      onKeyDown={key}
      onClick={(e) => { if (e.target === e.currentTarget) dialog.current!.close() }} // bấm ra ngoài
      onContextMenu={(e) => {
        e.preventDefault()
        dialog.current!.close()
      }}
    >
      <div role="menu">
        {choices.map((choice, i) =>
          choice === null ? (
            <hr key={i} />
          ) : (
            <button
              key={i}
              role="menuitem"
              onClick={() => {
                dialog.current!.close()
                choice.run()
              }}
            >
              <span>{choice.label}</span>
              {choice.keys && <kbd>{choice.keys}</kbd>}
            </button>
          ),
        )}
      </div>
    </dialog>
  )
}
