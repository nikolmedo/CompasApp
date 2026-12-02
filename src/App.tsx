import { useEffect } from 'react'
import { useT } from './i18n/strings'
import { useLesson } from './lessons/runner'
import { connectMidi, dismissToast, keyDown, keyUp, padDown, padUp, redo, releaseAllUiInputs, setOctave, togglePlay, toggleRecord, undo } from './state/performer'
import { useShallow } from 'zustand/react/shallow'
import { set, useStore, visibleViews } from './state/store'
import { installUpdate, startUpdateChecks } from './state/updates'
import { Controller } from './ui/Controller'
import { Groove } from './ui/Groove'
import { Learn } from './ui/Learn'
import { Tracks, Transport } from './ui/Loop'
import { Setup } from './ui/Setup'
import { SidePanel } from './ui/SidePanel'

/** Computer keyboard as a piano: the home row is white keys, the row above is black keys. */
const NOTE_KEYS: Record<string, number> = {
  a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11, k: 12, o: 13, l: 14, p: 15,
}

function useComputerKeyboard() {
  useEffect(() => {
    const typing = (event: KeyboardEvent) =>
      event.target instanceof HTMLElement && event.target.matches('input:not([type=range]):not([type=checkbox]), select, textarea')
    const down = (event: KeyboardEvent) => {
      const state = useStore.getState()
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !typing(event)) {
        const key = event.key.toLowerCase()
        if (key === 'z') {
          event.preventDefault()
          if (event.shiftKey) redo()
          else undo()
          return
        }
        if (key === 'y') {
          event.preventDefault()
          redo()
          return
        }
      }
      if (event.key === 'Escape' && state.learn) {
        set({ learn: null })
        event.preventDefault()
        return
      }
      if (typing(event) || event.metaKey || event.ctrlKey || event.altKey || event.repeat) return
      const key = event.key.toLowerCase()
      const lessonBusy = state.view === 'learn' && ['countIn', 'playing', 'listening'].includes(useLesson.getState().phase)
      if (key in NOTE_KEYS) keyDown(60 + NOTE_KEYS[key], 0.8, 'ui', event.shiftKey)
      else if (/^[1-8]$/.test(key)) padDown(state.bank * 8 + Number(key) - 1, 0.9)
      else if (key === 'z') setOctave(state.octave - 1)
      else if (key === 'x') setOctave(state.octave + 1)
      else if (key === 'r' && state.view !== 'setup' && !lessonBusy) toggleRecord()
      else if (key === ' ' && state.view !== 'setup' && !lessonBusy) togglePlay()
      else return
      event.preventDefault()
    }
    const up = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase()
      if (key in NOTE_KEYS) keyUp(60 + NOTE_KEYS[key], 'ui')
      else if (/^[1-8]$/.test(key)) for (const bank of [0, 1]) padUp(bank * 8 + Number(key) - 1)
    }
    // A dropdown that keeps focus would swallow the next note keys, so hand focus back once a value is picked.
    const release = (event: Event) => event.target instanceof HTMLSelectElement && event.target.blur()
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('change', release)
    window.addEventListener('blur', releaseAllUiInputs)
    return () => {
      window.removeEventListener('blur', releaseAllUiInputs)
      window.removeEventListener('change', release)
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  }, [])
}

function Header() {
  const t = useT()
  const view = useStore((s) => s.view)
  const mode = useStore((s) => s.mode)
  const lang = useStore((s) => s.lang)
  const device = useStore((s) => s.inputs[0]?.name)
  const views = useStore(useShallow(visibleViews))
  return (
    <header className="app-header">
      <span className="brand">Compas</span>
      <nav>
        {views.map((id) => (
          <button key={id} type="button" aria-current={view === id ? 'page' : undefined} onClick={() => set({ view: id })}>{t(id)}</button>
        ))}
      </nav>
      <div className="header-right">
        <div className="segmented" title={t('modeHint')}>
          {(['beginner', 'pro'] as const).map((id) => (
            <button key={id} type="button" aria-pressed={mode === id} onClick={() => set({ mode: id })}>{t(id)}</button>
          ))}
        </div>
        <button type="button" className="device-chip" onClick={() => set({ view: 'setup' })}>
          <span className={`dot${device ? ' on' : ''}`} />
          {device ?? t('noDevice')}
        </button>
        <button type="button" className="lang" onClick={() => set({ lang: lang === 'es' ? 'en' : 'es' })} aria-label={t('language')}>
          {lang.toUpperCase()}
        </button>
      </div>
    </header>
  )
}

function UpdateBanner() {
  const t = useT()
  const update = useStore((s) => s.update)
  const dismissed = useStore((s) => s.dismissedUpdate)
  if ((update.status !== 'available' && update.status !== 'downloaded') || update.version === dismissed) return null
  const message = update.status === 'available' ? 'updateAvailable' : update.error ? 'updateInstallFailed' : 'updateReady'
  return (
    <div className="update-banner" role="status">
      <span className="grow">{t(message).replace('{version}', update.version)}</span>
      {update.status === 'downloaded' && (
        <button type="button" className="primary" onClick={installUpdate}>{t('restartToUpdate')}</button>
      )}
      {/* target=_blank goes through the main process, which opens https links in the system browser. */}
      {update.status === 'available' && <a className="button primary" href={update.downloadUrl} target="_blank" rel="noreferrer">{t('download')}</a>}
      <a className="button" href={update.pageUrl} target="_blank" rel="noreferrer">{t('whatsNew')}</a>
      <button type="button" aria-label={t('dismiss')} title={t('dismiss')} onClick={() => set({ dismissedUpdate: update.version })}>×</button>
    </div>
  )
}

function Toast() {
  const t = useT()
  const toast = useStore((s) => s.toast)
  const canUndo = useStore((s) => s.canUndo)
  if (!toast) return null
  return (
    <div className="toast" role="status">
      <span>{t(toast.key)}</span>
      {toast.undo && canUndo && (
        <button type="button" onClick={() => { undo(); dismissToast() }}>{t('undo')}</button>
      )}
      <button type="button" className="link" aria-label={t('dismiss')} onClick={dismissToast}>×</button>
    </div>
  )
}

export function App() {
  const view = useStore((s) => s.view)
  const lang = useStore((s) => s.lang)
  useComputerKeyboard()
  useEffect(() => void connectMidi(), [])
  useEffect(() => {
    let stop: (() => void) | undefined
    let cancelled = false
    void startUpdateChecks().then((cleanup) => (cancelled ? cleanup() : (stop = cleanup)))
    return () => {
      cancelled = true
      stop?.()
    }
  }, [])
  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])

  return (
    <div className={`app view-${view}`}>
      {/* One grid row for both, so the banner does not shift the rows the layout defines. */}
      <div className="top">
        <Header />
        <UpdateBanner />
      </div>
      {view !== 'setup' && <Transport />}
      <main>
        {view === 'play' && (
          <div className="play">
            <div className="stage">
              <Tracks />
              <Controller />
            </div>
            <SidePanel />
          </div>
        )}
        {view === 'groove' && <Groove />}
        {view === 'learn' && <Learn />}
        {view === 'setup' && <Setup />}
      </main>
      <Toast />
    </div>
  )
}
