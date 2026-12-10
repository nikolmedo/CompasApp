import { useRef, type ReactNode } from 'react'

export interface MenuItem {
  label: string
  onPick: () => void
  disabled?: boolean
  title?: string
}

/**
 * The app's one menu pattern: a button that names what it holds, with a caret, opening a short list under it. Every
 * menu uses it (File, Add, the loop's actions), so a menu always looks like a menu and never hides behind an unlabeled
 * icon. `align` is the side of the button the list lines up with.
 */
export function Menu({ id, label, icon, items, disabled, title, className = '', align = 'left' }: {
  id: string
  label: string
  icon?: ReactNode
  items: (MenuItem | 'separator')[]
  disabled?: boolean
  title?: string
  className?: string
  align?: 'left' | 'right'
}) {
  const list = useRef<HTMLDivElement>(null)
  const anchor = `--${id}`
  return (
    <>
      <button type="button" className={`menu-button ${className}`.trim()} popoverTarget={id} disabled={disabled} title={title}
        style={{ anchorName: anchor } as React.CSSProperties}>
        {icon}
        {label}
        <span className="caret" aria-hidden="true">▾</span>
      </button>
      <div ref={list} id={id} popover="auto" className={`file-menu-list${align === 'left' ? ' align-left' : ''}`}
        style={{ positionAnchor: anchor } as React.CSSProperties}>
        {items.map((item, i) => item === 'separator' ? <hr key={`separator-${i}`} /> : (
          <button key={item.label} type="button" disabled={item.disabled} title={item.title}
            onClick={() => { list.current?.hidePopover(); item.onPick() }}>
            {item.label}
          </button>
        ))}
      </div>
    </>
  )
}
