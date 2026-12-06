import { useRef, useState } from 'react'
import { useT } from '../i18n/strings'
import { exportGrooveWav, openSong, saveSong, startFreshGroove } from '../state/performer'

/**
 * Groove's save, open and export, in a menu at the right end of the transport bar so they take no room above the
 * song. A saved file opens back in Groove. Progress and errors show beside the menu button, since the menu closes.
 */
export function GrooveFileMenu() {
  const t = useT()
  const input = useRef<HTMLInputElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const run = (action: () => void) => () => {
    menu.current?.hidePopover()
    action()
  }
  const exportAs = async (mode: 'part' | 'song') => {
    setBusy(true)
    setMessage({ text: t('grooveExporting'), error: false })
    const skipped = await exportGrooveWav(mode)
    setBusy(false)
    if (!skipped) setMessage({ text: t('grooveExportFailed'), error: true })
    else setMessage(skipped.length ? { text: t('grooveExportSkipped').replace('{names}', skipped.join(', ')), error: true } : null)
  }
  return (
    <div className="file-menu">
      {message && <small className={message.error ? 'error' : 'hint'} role={message.error ? 'alert' : 'status'}>{message.text}</small>}
      <button type="button" popoverTarget="groove-file-menu" style={{ anchorName: '--file-menu' } as React.CSSProperties}>
        {t('grooveFileMenu')} ▾
      </button>
      <div ref={menu} id="groove-file-menu" popover="auto" className="file-menu-list" style={{ positionAnchor: '--file-menu' } as React.CSSProperties}>
        <button type="button" onClick={run(startFreshGroove)} title={t('grooveNewHint')}>{t('grooveNew')}</button>
        <button type="button" onClick={run(() => input.current?.click())}>{t('open')}</button>
        <button type="button" onClick={run(() => void saveSong())} title={t('grooveFileHint')}>{t('save')}</button>
        <button type="button" disabled={busy} onClick={run(() => void exportAs('song'))}>{t('grooveExportSong')}</button>
        <button type="button" disabled={busy} onClick={run(() => void exportAs('part'))}>{t('grooveExportPart')}</button>
      </div>
      <input
        ref={input} type="file" accept=".compas,.json,application/json" hidden
        onChange={async (e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) setMessage((await openSong(file)) ? null : { text: t('openFailed'), error: true })
        }}
      />
    </div>
  )
}
