import { useRef } from 'react'

export interface AddChoice {
  label: string
  onPick: () => void
}

/**
 * A "+ Add" button that opens a short list of what can be added (a regular layer or a pad layer, a synth or a drum
 * track). Disabled at the limit, with the limit as its title.
 */
export function AddMenu({ id, label, choices, disabled, title }: { id: string; label: string; choices: AddChoice[]; disabled: boolean; title: string }) {
  const menu = useRef<HTMLDivElement>(null)
  const anchor = `--${id}`
  return (
    <>
      <button type="button" className="add-menu" popoverTarget={id} disabled={disabled} title={disabled ? title : undefined} style={{ anchorName: anchor } as React.CSSProperties}>
        + {label} ▾
      </button>
      <div ref={menu} id={id} popover="auto" className="file-menu-list add-menu-list" style={{ positionAnchor: anchor } as React.CSSProperties}>
        {choices.map((choice) => (
          <button key={choice.label} type="button" onClick={() => { menu.current?.hidePopover(); choice.onPick() }}>{choice.label}</button>
        ))}
      </div>
    </>
  )
}
