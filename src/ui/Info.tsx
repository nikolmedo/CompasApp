import { useId } from 'react'

/** A small "i" that opens a note, for explanations that would crowd the screen if always shown. */
export function Info({ text, label }: { text: string; label: string }) {
  const id = useId()
  const anchor = `--info${id.replace(/:/g, '')}`
  return (
    <>
      <button type="button" className="info" popoverTarget={id} aria-label={label} style={{ anchorName: anchor } as React.CSSProperties}>
        i
      </button>
      <div id={id} popover="auto" className="info-note" style={{ positionAnchor: anchor } as React.CSSProperties}>
        {text}
      </div>
    </>
  )
}

/**
 * The app's one mark for controls the connected MPK owns: a chip that says so and opens why, with what to do instead.
 * Every place the MPK takes over (its buttons, key and scale, the arpeggiator) uses this same chip.
 */
export function DeviceOwned({ text, label }: { text: string; label: string }) {
  const id = useId()
  const anchor = `--owned${id.replace(/:/g, '')}`
  return (
    <>
      <button type="button" className="device-owned" popoverTarget={id} aria-label={`${label}. ${text}`} title={label}
        style={{ anchorName: anchor } as React.CSSProperties}>
        {label}
        <span className="device-owned-i" aria-hidden="true">i</span>
      </button>
      <div id={id} popover="auto" className="info-note" style={{ positionAnchor: anchor } as React.CSSProperties}>
        {text}
      </div>
    </>
  )
}
