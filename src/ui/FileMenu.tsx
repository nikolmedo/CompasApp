import { useRef, useState } from 'react'
import { useT } from '../i18n/strings'
import { exportGrooveWav, exportMidi, exportWav, openSong, saveSong, startFresh, startFreshGroove } from '../state/performer'
import { useStore } from '../state/store'

/**
 * New, open, save and export, in one menu at the right end of the transport, the same place in Play and Groove. Each
 * view lists its own items: a saved file opens back in the view it came from. Progress and errors show beside the
 * menu button, since the menu closes.
 */
export function FileMenu() {
  const t = useT()
  const groove = useStore((s) => s.view === 'groove')
  const input = useRef<HTMLInputElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const run = (action: () => void) => () => {
    menu.current?.hidePopover()
    action()
  }
  const exportGroove = async (mode: 'part' | 'song') => {
    setBusy(true)
    setMessage({ text: t('grooveExporting'), error: false })
    const skipped = await exportGrooveWav(mode)
    setBusy(false)
    if (!skipped) setMessage({ text: t('grooveExportFailed'), error: true })
    else setMessage(skipped.length ? { text: t('grooveExportSkipped').replace('{names}', skipped.join(', ')), error: true } : null)
  }
  const exportLoop = async () => {
    setBusy(true)
    setMessage({ text: t('grooveExporting'), error: false })
    try {
      await exportWav()
      setMessage(null)
    } catch {
      setMessage({ text: t('grooveExportFailed'), error: true })
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="file-menu">
      {message && <small className={message.error ? 'error' : 'hint'} role={message.error ? 'alert' : 'status'}>{message.text}</small>}
      <button type="button" className="menu-button" popoverTarget="file-menu" style={{ anchorName: '--file-menu' } as React.CSSProperties}>
        <FileIcon />
        {t('fileMenu')}
        <span className="caret" aria-hidden="true">▾</span>
      </button>
      <div ref={menu} id="file-menu" popover="auto" className="file-menu-list" style={{ positionAnchor: '--file-menu' } as React.CSSProperties}>
        <button type="button" onClick={run(groove ? startFreshGroove : startFresh)} title={t(groove ? 'grooveNewHint' : 'newSongHint')}>{t('fileNew')}</button>
        <button type="button" onClick={run(() => input.current?.click())}>{t('open')}</button>
        <button type="button" onClick={run(() => void saveSong())} title={t(groove ? 'grooveFileHint' : 'songHint')}>{t('save')}</button>
        <hr />
        {groove ? (
          <>
            <button type="button" disabled={busy} onClick={run(() => void exportGroove('song'))}>{t('grooveExportSong')}</button>
            <button type="button" disabled={busy} onClick={run(() => void exportGroove('part'))}>{t('grooveExportPart')}</button>
          </>
        ) : (
          <>
            <button type="button" disabled={busy} onClick={run(() => void exportLoop())}>{t('exportWav')}</button>
            <button type="button" onClick={run(exportMidi)}>{t('exportMidi')}</button>
          </>
        )}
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

function FileIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
      <path d="M2 4.5V13h12V6H8L6.5 4.5z" />
    </svg>
  )
}
