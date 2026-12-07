import { useEffect } from 'react'
import { useT } from './i18n/strings'
import { useLesson } from './lessons/runner'
import { connectMidi, dismissToast, keyDown, keyUp, padDown, padUp, redo, releaseAllUiInputs, setOctave, togglePlay, toggleRecord, undo } from './state/performer'
import { useShallow } from 'zustand/react/shallow'
import { set, useStore, visibleViews } from './state/store'
import { initPlugins } from './state/plugins'
import { initUserSounds } from './state/userSounds'
import { installUpdate, startUpdateChecks } from './state/updates'
import { Controller } from './ui/Controller'
import { Groove } from './ui/Groove'
import { Learn } from './ui/Learn'
import { Tracks, Transport } from './ui/Loop'
import { openSetup, Setup } from './ui/Setup'
import { SidePanel } from './ui/SidePanel'

/**
 * Computer keyboard as a piano: the home row is white keys, the row above is black keys.
 * Keyed by physical key (event.code), so the layout and held modifiers do not change which key it is.
 */
export const NOTE_KEYS: Record<string, number> = {
  KeyA: 0, KeyW: 1, KeyS: 2, KeyE: 3, KeyD: 4, KeyF: 5, KeyT: 6, KeyG: 7, KeyY: 8, KeyH: 9, KeyU: 10, KeyJ: 11, KeyK: 12, KeyO: 13, KeyL: 14, KeyP: 15,
}

/** Computer keyboard legend for each raw MIDI note on the 25-key bed (C4 = 60 upwards). */
export const KEY_CAPS: Record<number, string> = Object.fromEntries(
  Object.entries(NOTE_KEYS).map(([code, semi]) => [60 + semi, code.slice(3)]),
)

/** Pad number 0-7 for the physical keys 1-8 of the number row or the numeric keypad (Numpad1-8), -1 for any other key. */
const padOfCode = (code: string) => (/^(Digit|Numpad)[1-8]$/.test(code) ? Number(code.slice(-1)) - 1 : -1)

function useComputerKeyboard() {
  useEffect(() => {
    const typing = (event: KeyboardEvent) =>
      event.target instanceof HTMLElement && event.target.matches('input:not([type=range]):not([type=checkbox]), select, textarea')
    // Space is how a focused checkbox or radio changes its value; on a button it keeps meaning play/stop.
    const spaceChangesValue = (event: KeyboardEvent) =>
      event.target instanceof HTMLElement && event.target.matches('input[type=checkbox], input[type=radio]')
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
      const code = event.code
      const lessonBusy = state.view === 'learn' && ['countIn', 'playing', 'listening'].includes(useLesson.getState().phase)
      if (code in NOTE_KEYS) keyDown(60 + NOTE_KEYS[code], 0.8, 'ui', event.shiftKey)
      else if (padOfCode(code) >= 0) padDown(state.bank * 8 + padOfCode(code), 0.9)
      else if (code === 'KeyZ') setOctave(state.octave - 1)
      else if (code === 'KeyX') setOctave(state.octave + 1)
      else if (code === 'KeyR' && state.view !== 'setup' && !lessonBusy) toggleRecord()
      else if (code === 'Space' && state.view !== 'setup' && !lessonBusy && !spaceChangesValue(event)) togglePlay()
      else return
      event.preventDefault()
    }
    const up = (event: KeyboardEvent) => {
      if (event.code in NOTE_KEYS) keyUp(60 + NOTE_KEYS[event.code], 'ui')
      else if (padOfCode(event.code) >= 0) for (const bank of [0, 1]) padUp(bank * 8 + padOfCode(event.code))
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
  const device = useStore((s) => s.inputs[0]?.name)
  const views = useStore(useShallow(visibleViews))
  return (
    <header className="app-header">
      <span className="brand">Compas</span>
      <nav aria-label={t('primaryNav')}>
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
        <button type="button" className="device-chip" onClick={() => openSetup('device')}>
          <span className={`dot${device ? ' on' : ''}`} />
          {device ?? t('noDevice')}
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
    void initPlugins()
    void initUserSounds()
  }, [])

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
        {/* Play and Groove share one frame: their content, then the same side panel. */}
        {(view === 'play' || view === 'groove') && (
          <div className="workspace">
            {view === 'play' ? (
              <div className="stage">
                <Tracks />
                <Controller />
              </div>
            ) : <Groove />}
            <SidePanel />
          </div>
        )}
        {view === 'learn' && <Learn />}
        {view === 'setup' && <Setup />}
      </main>
      <Toast />
    </div>
  )
}
