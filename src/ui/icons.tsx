/** Line icons drawn at the text's size in the current colour. Each button that shows one alone keeps its name as label and title. */
const icon = (paths: React.ReactNode) =>
  function Icon() {
    return (
      <svg className="icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5"
        strokeLinecap="round" strokeLinejoin="round">
        {paths}
      </svg>
    )
  }

export const UndoIcon = icon(<><path d="M5.5 3 2.5 6l3 3" /><path d="M2.5 6H10a3.5 3.5 0 0 1 0 7H7" /></>)
export const RedoIcon = icon(<><path d="M10.5 3l3 3-3 3" /><path d="M13.5 6H6a3.5 3.5 0 0 0 0 7h3" /></>)
export const MetronomeIcon = icon(<><path d="M6 2h4l2.5 12h-9z" /><path d="M8 11 11.5 4" /><path d="M4.4 10h7.2" /></>)
export const MoreIcon = icon(<><circle cx="3.5" cy="8" r=".6" /><circle cx="8" cy="8" r=".6" /><circle cx="12.5" cy="8" r=".6" /></>)
