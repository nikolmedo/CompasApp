import { useRef, useState } from 'react'
import { ARP_MODES, DIVISIONS, type ArpMode, type ArpSettings, type Division, type StepState } from '../core/arp'
import type { Tip } from '../core/coach'
import { TIPS, useT } from '../i18n/strings'
import { LESSONS } from '../lessons/lessons'
import {
  clearAll, clearPadSample, exportMidi, exportWav, loadPadSample, openSong, quantizeAll, saveSong, setArp, signal, startFresh,
} from '../state/performer'
import { set, sidePanels, useStore } from '../state/store'
import { useDeviceOwnsKeys } from './hardware'
import { Info } from './Info'
import { usePadNames } from './pads'

function runTipAction(action: NonNullable<Tip['action']>) {
  const state = useStore.getState()
  switch (action) {
    case 'scaleOn': set({ scaleOn: true }); return signal('scale')
    case 'chordOn': set({ chordOn: true }); return signal('chord')
    case 'arpOn': return setArp(true)
    case 'metronomeOn': return set({ metronome: true })
    case 'quantizeOn': return set({ quantize: '1/16' })
    case 'openLessons': return set({ view: 'learn' })
    case 'armNextTrack': {
      const free = state.tracks.find((track) => track.kind === 'keys' && track.notes.length === 0)
      if (free) set({ armed: free.id })
    }
  }
}

function Coach() {
  const t = useT()
  const stored = useStore((s) => s.tip)
  const lang = useStore((s) => s.lang)
  const done = useStore((s) => Object.keys(s.lessonsDone).length)
  const allDone = useStore((s) => LESSONS.every((lesson) => s.lessonsDone[lesson.id]))
  const showLessons = useStore((s) => s.showLessons)
  // The coach refreshes once audio starts; until then the stored first tip must not point to hidden lessons.
  const tip: Tip = !showLessons && stored.action === 'openLessons' ? { id: 'startFree' } : stored
  const [title, body] = TIPS[tip.id][lang]
  return (
    <div className="coach">
      <article key={tip.id} className="tip">
        <h3>{title}</h3>
        <p>{body}</p>
        {tip.action && (
          <button type="button" className="primary" onClick={() => runTipAction(tip.action!)}>
            {tip.action === 'openLessons' ? t('lessonsTitle') : t('doIt')}
          </button>
        )}
      </article>
      {/* Once every lesson is done the shortcut has nothing left to offer; Learn still lists them. */}
      {showLessons && !allDone && (
        <button type="button" className="lesson-progress" onClick={() => set({ view: 'learn' })}>
          <span>{t('lessonsTitle')}</span>
          <span className="pips">{LESSONS.map((lesson, i) => <i key={lesson.id} className={i < done ? 'done' : ''} />)}</span>
          <span className="mono">{done}/{LESSONS.length}</span>
        </button>
      )}
      <p className="hint">{t('keyboardHint')}</p>
    </div>
  )
}

const STEP_STATE_KEY = { on: 'stepState', accent: 'stepStateAccent', off: 'stepStateOff' } as const
const NEXT_STATE: Record<StepState, StepState> = { on: 'accent', accent: 'off', off: 'on' }

function ArpPanel() {
  const t = useT()
  const arp = useStore((s) => s.arp)
  const pro = useStore((s) => s.mode === 'pro')
  const freeze = useStore((s) => s.freeze)
  const repeatDivision = useStore((s) => s.repeatDivision)
  const locked = useDeviceOwnsKeys()
  const change = (patch: Partial<ArpSettings>) => set({ arp: { ...arp, ...patch } })
  const number = (label: string, key: 'octaves' | 'swing' | 'gate' | 'mutatePercent' | 'randomPercent' | 'accentAmount', min: number, max: number) => (
    <label className="row">
      <span>{label}</span>
      <input type="range" min={min} max={max} value={arp[key]} onChange={(e) => change({ [key]: Number(e.target.value) })} />
      <output className="mono">{arp[key]}</output>
    </label>
  )
  const setStep = (index: number, patch: Partial<ArpSettings['steps'][number]>) =>
    change({ steps: arp.steps.map((step, i) => (i === index ? { ...step, ...patch } : step)) })

  return (
    <>
    {locked && <p className="locked-note">{t('arpLocked')} <Info label={t('whyDisabled')} text={t('arpOnDevice')} /></p>}
    <fieldset className="form plain" disabled={locked}>
      <label className="row">
        <span>{t('mode')}</span>
        <select value={arp.mode} onChange={(e) => change({ mode: e.target.value as ArpMode })}>
          {ARP_MODES.map((mode) => <option key={mode}>{mode}</option>)}
        </select>
      </label>
      <label className="row">
        <span>{t('division')}</span>
        <select value={arp.division} onChange={(e) => change({ division: e.target.value as Division })}>
          {DIVISIONS.map((division) => <option key={division}>{division}</option>)}
        </select>
      </label>
      {number(t('octaves'), 'octaves', 1, 4)}
      {number(t('swing'), 'swing', 50, 75)}
      <label className="row">
        <span>{t('repeatRate')}</span>
        <select value={repeatDivision} onChange={(e) => set({ repeatDivision: e.target.value as Division })}>
          {DIVISIONS.map((division) => <option key={division}>{division}</option>)}
        </select>
      </label>
      {pro && (
        <>
          {number(t('gate'), 'gate', 10, 99)}
          <label className="check"><input type="checkbox" checked={arp.mutate} onChange={(e) => change({ mutate: e.target.checked })} />{t('mutate')}</label>
          {arp.mutate && number(t('mutatePercent'), 'mutatePercent', 0, 99)}
          {number(t('random'), 'randomPercent', 1, 99)}
          <label className="check"><input type="checkbox" checked={freeze} onChange={(e) => set({ freeze: e.target.checked, latch: e.target.checked || useStore.getState().latch })} />{t('freeze')}</label>
          <label className="check"><input type="checkbox" checked={arp.pattern} onChange={(e) => change({ pattern: e.target.checked })} />{t('pattern')}</label>
          {arp.pattern && (
            <>
              <div className="arp-steps" style={{ '--count': arp.patternLength } as React.CSSProperties}>
                {arp.steps.slice(0, arp.patternLength).map((step, i) => (
                  <div key={i} className="step-cell">
                    <button type="button" className={`step ${step.state}`} aria-label={`${i + 1}: ${t(STEP_STATE_KEY[step.state])}`} onClick={() => setStep(i, { state: NEXT_STATE[step.state] })} />
                    <button type="button" className={`flag${step.sustain ? ' on sustain' : ''}`} aria-label={t('stepSustain')} aria-pressed={step.sustain} title={t('stepSustain')} onClick={() => setStep(i, { sustain: !step.sustain })}>S</button>
                    <button type="button" className={`flag${step.ratchet ? ' on ratchet' : ''}`} aria-label={t('stepRatchet')} aria-pressed={step.ratchet} title={t('stepRatchet')} onClick={() => setStep(i, { ratchet: !step.ratchet })}>R</button>
                  </div>
                ))}
              </div>
              <p className="hint">{t('patternHint')}</p>
              <label className="row">
                <span>{t('style')}</span>
                <select value={arp.patternStyle} onChange={(e) => change({ patternStyle: e.target.value as 'Skip' | 'Rest' })}>
                  <option>Skip</option><option>Rest</option>
                </select>
              </label>
              <label className="row">
                <span>{t('length')}</span>
                <select value={arp.patternLength} onChange={(e) => change({ patternLength: Number(e.target.value) as 8 | 16 })}>
                  <option>8</option><option>16</option>
                </select>
              </label>
              {number(t('accentAmount'), 'accentAmount', 10, 100)}
            </>
          )}
        </>
      )}
    </fieldset>
    </>
  )
}

function Samples() {
  const t = useT()
  const bank = useStore((s) => s.bank)
  const names = useStore((s) => s.sampleNames)
  const padNames = usePadNames()
  const input = useRef<HTMLInputElement>(null)
  const target = useRef(0)
  const [failed, setFailed] = useState(false)
  return (
    <div className="samples">
      <h4>{t('samples')} · {t('bankLabel')} {bank ? 'B' : 'A'}</h4>
      <p className="hint">{t('samplesHint')}</p>
      <input
        ref={input} type="file" accept="audio/*" hidden
        onChange={async (e) => {
          const file = e.target.files?.[0]
          if (file) setFailed(!(await loadPadSample(target.current, file)))
          e.target.value = ''
        }}
      />
      {failed && <p className="error" role="alert">{t('sampleFailed')}</p>}
      {Array.from({ length: 8 }, (_, slot) => {
        const index = bank * 8 + slot
        return (
          <div key={index} className="row">
            <span className="mono">{slot + 1}</span>
            <span className="grow">{padNames[index]}</span>
            {names[index]
              ? <button type="button" onClick={() => clearPadSample(index)}>{t('remove')}</button>
              : <button type="button" onClick={() => { target.current = index; input.current?.click() }}>{t('load')}</button>}
          </div>
        )
      })}
    </div>
  )
}

function SongPanel() {
  const t = useT()
  const pro = useStore((s) => s.mode === 'pro')
  const input = useRef<HTMLInputElement>(null)
  const [failed, setFailed] = useState(false)
  return (
    <div className="form">
      <p className="hint">{t('songHint')}</p>
      <div className="button-grid">
        <button type="button" onClick={saveSong}>{t('save')}</button>
        <button type="button" onClick={() => input.current?.click()}>{t('open')}</button>
        <button type="button" onClick={() => void exportWav()}>{t('exportWav')}</button>
        <button type="button" onClick={exportMidi}>{t('exportMidi')}</button>
        <button type="button" onClick={quantizeAll}>{t('quantizeNow')}</button>
        <button type="button" onClick={clearAll}>{t('clearAll')}</button>
        <button type="button" onClick={startFresh}>{t('newSong')}</button>
      </div>
      <input
        ref={input} type="file" accept=".compas,.json,application/json" hidden
        onChange={async (e) => { const file = e.target.files?.[0]; if (file) setFailed(!(await openSong(file))); e.target.value = '' }}
      />
      {failed && <p className="error" role="alert">{t('openFailed')}</p>}
      {pro && <Samples />}
    </div>
  )
}

/**
 * Guided mode leads with the coach; Pro mode swaps it for the full arpeggiator and project tools. Collapsed, the
 * panel is a narrow strip of its tab names, and picking one opens it there; the loop gets the width back.
 */
export function SidePanel() {
  const t = useT()
  const mode = useStore((s) => s.mode)
  const showLessons = useStore((s) => s.showLessons)
  const selected = useStore((s) => s.panel)
  const open = useStore((s) => s.sidePanelOpen)
  const tabs = sidePanels({ mode, showLessons })
  const panel = tabs.includes(selected) ? selected : tabs[0]
  const toggle = (
    <button type="button" className="side-toggle" aria-expanded={open} aria-controls="side-panel" title={t(open ? 'closePanel' : 'openPanel')}
      aria-label={t(open ? 'closePanel' : 'openPanel')} onClick={() => set({ sidePanelOpen: !open })}>{open ? '»' : '«'}</button>
  )
  if (!open) {
    return (
      <aside className="side collapsed" id="side-panel">
        {toggle}
        {tabs.map((tab) => (
          <button key={tab} type="button" className="side-tab" onClick={() => set({ panel: tab, sidePanelOpen: true })}>{t(tab)}</button>
        ))}
      </aside>
    )
  }
  return (
    <aside className="side" id="side-panel">
      <div className="tabs" role="tablist">
        {tabs.map((tab) => (
          <button key={tab} type="button" role="tab" aria-selected={tab === panel} onClick={() => set({ panel: tab })}>{t(tab)}</button>
        ))}
        {toggle}
      </div>
      {panel === 'coach' && <Coach />}
      {panel === 'arp' && <ArpPanel />}
      {panel === 'song' && <SongPanel />}
    </aside>
  )
}
