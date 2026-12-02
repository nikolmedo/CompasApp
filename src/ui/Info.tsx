import { useId } from 'react'

/** A small "i" that opens a note, for explanations that would crowd the screen if always shown. */
export function Info({ text, label }: { text: string; label: string }) {
  const id = useId()
  const anchor = `--info${id.replace(/:/g, '')}`
  return (
    <>
      <button type="button" className="info" popoverTarget={id} aria-label={label} title={text} style={{ anchorName: anchor } as React.CSSProperties}>
        i
      </button>
      <div id={id} popover="auto" className="info-note" style={{ positionAnchor: anchor } as React.CSSProperties}>
        {text}
      </div>
    </>
  )
}
