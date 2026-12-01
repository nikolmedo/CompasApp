import { useRef, type PointerEvent as ReactPointerEvent } from 'react'
import { PAD_COLORS, PAD_NAMES } from '../audio/sounds'
import { KNOB_LABELS, SHIFT_PADS, useT } from '../i18n/strings'
import { CHORD_TYPES, NOTE_NAMES, noteName, pitchClass, SCALE_IDS, scalePitchClasses, SOLFEGE, type ChordType, type ScaleId } from '../core/theory'
import { audio, keyDown, keyUp, padDown, padUp, resetKnob, runAction, setArp, setKnob, setLatch, setOctave, signal } from '../state/performer'
import { KNOBS, set, useStore } from '../state/store'

const LOW = 48
const HIGH = 72
const BLACK = new Set([1, 3, 6, 8, 10])

/** Lower on the key or pad = harder hit, so a mouse can still play dynamics. */
function velocityFromBox(element: HTMLElement, clientY: number): number {
  const box = element.getBoundingClientRect()
  const depth = (clientY - box.top) / box.height
  return Math.min(1, Math.max(0.25, 0.3 + depth * 0.75))
}

function Keyboard({ targetPitchClasses = [] }: { targetPitchClasses?: number[] }) {
  const key = useStore((s) => s.key)
  const scale = useStore((s) => s.scale)
  const guided = useStore((s) => s.scaleOn || s.chordOn)
  const shift = useStore((s) => s.shift)
  const offset = useStore((s) => s.octave * 12 + s.transpose)
  const active = useStore((s) => s.activeKeys)
  const lang = useStore((s) => s.lang)
  const marks = useStore((s) => s.keyMarks && s.mode !== 'pro')
  const inScale = scalePitchClasses(key, scale)
  const names = lang === 'es' ? SOLFEGE : NOTE_NAMES
  const dragging = useRef(new Map<number, number>())

  const whites: number[] = []
  for (let note = LOW; note <= HIGH; note++) if (!BLACK.has(note % 12)) whites.push(note)

  const keyElFrom = (target: EventTarget | null) => (target instanceof HTMLElement ? target.closest<HTMLElement>('[data-raw]') : null)

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const el = keyElFrom(event.target)
    if (!el) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    const raw = Number(el.dataset.raw)
    dragging.current.set(event.pointerId, raw)
    keyDown(raw, velocityFromBox(el, event.clientY), 'ui', event.shiftKey || shift)
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const prev = dragging.current.get(event.pointerId)
    if (prev === undefined) return
    const el = keyElFrom(document.elementFromPoint(event.clientX, event.clientY))
    if (!el) return
    const next = Number(el.dataset.raw)
    if (next === prev) return
    keyUp(prev, 'ui')
    dragging.current.set(event.pointerId, next)
    keyDown(next, velocityFromBox(el, event.clientY), 'ui', event.shiftKey || shift)
  }

  const onPointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    const prev = dragging.current.get(event.pointerId)
    if (prev === undefined) return
    dragging.current.delete(event.pointerId)
    keyUp(prev, 'ui')
  }

  const renderKey = (note: number, black: boolean, whiteIndex: number) => {
    const sounding = note + offset
    const pc = pitchClass(sounding)
    const classes = ['key', black ? 'black' : 'white']
    // The root mark is optional; the rest of the scale only shows while Scale or Chord is steering the keys.
    if (pc === key) {
      if (marks) classes.push('root')
    } else if (guided) classes.push(inScale.includes(pc) ? 'in' : 'out')
    if (targetPitchClasses.includes(pc)) classes.push('target')
    if (active.includes(sounding)) classes.push('down')
    return (
      <button
        key={note}
        type="button"
        className={classes.join(' ')}
        data-raw={note}
        data-key={sounding}
        style={black ? { left: `calc(${whiteIndex} * 100% / ${whites.length})` } : undefined}
        aria-label={`${noteName(sounding)}${Math.floor(sounding / 12) - 1}`}
        tabIndex={-1}
      >
        {marks && <span>{names[pc]}{!black && pc === 0 ? Math.floor(sounding / 12) - 1 : ''}</span>}
      </button>
    )
  }

  let whiteIndex = 0
  const keys = []
  for (let note = LOW; note <= HIGH; note++) {
    const black = BLACK.has(note % 12)
    keys.push(renderKey(note, black, whiteIndex))
    if (!black) whiteIndex++
  }
  return (
    <div
      className="keyboard"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
    >
      {keys}
    </div>
  )
}

function Pads({ targetPads = [] }: { targetPads?: number[] }) {
  const bank = useStore((s) => s.bank)
  const shift = useStore((s) => s.shift)
  const active = useStore((s) => s.activePads)
  const lang = useStore((s) => s.lang)
  const samples = useStore((s) => s.sampleNames)
  const chordOn = useStore((s) => s.chordOn)
  const scaleOn = useStore((s) => s.scaleOn)
  // While SHIFT is held the hardware lights the pad of each mode that is on.
  const flags: Record<number, boolean> = { 4: chordOn, 6: scaleOn }

  const shiftFunction = (slot: number) => {
    const state = useStore.getState()
    if (slot === 4) {
      set({ chordOn: !state.chordOn })
      signal('chord')
    } else if (slot === 6) {
      set({ scaleOn: !state.scaleOn })
      signal('scale')
    } else if (slot === 5 || slot === 7) {
      document.getElementById(slot === 5 ? 'chord-type' : 'scale-select')?.focus()
    } else {
      set({ lcd: { big: SHIFT_PADS[lang][slot], sub: 'MPK' } })
    }
    set({ shift: false })
  }

  // Same arrangement as the hardware: pads 5-8 on the top row, 1-4 below.
  return (
    <div className={`pads${shift ? ' shifted' : ''}`}>
      {[4, 5, 6, 7, 0, 1, 2, 3].map((slot) => {
        const index = bank * 8 + slot
        return (
          <button
            key={slot}
            type="button"
            className={`pad${active.includes(index) ? ' lit' : ''}${shift && flags[slot] ? ' on' : ''}${targetPads.includes(index) ? ' target' : ''}`}
            data-pad={index}
            style={{ '--pad': PAD_COLORS[slot] } as React.CSSProperties}
            onPointerDown={(event) => {
              event.preventDefault()
              if (shift) return shiftFunction(slot)
              event.currentTarget.setPointerCapture(event.pointerId)
              padDown(index, velocityFromBox(event.currentTarget, event.clientY))
            }}
            onPointerUp={() => padUp(index)}
            onPointerCancel={() => padUp(index)}
          >
            <b>{slot + 1}</b>
            <span>{shift ? SHIFT_PADS[lang][slot] : (samples[index] ?? PAD_NAMES[index])}</span>
          </button>
        )
      })}
    </div>
  )
}

function Knob({ index }: { index: number }) {
  const value = useStore((s) => s.knobs[index])
  const lang = useStore((s) => s.lang)
  const drag = useRef<{ y: number; value: number } | null>(null)
  const label = KNOB_LABELS[KNOBS[index]][lang]
  const percent = Math.round(value * 100)
  return (
    <div className="knob-cell">
      <div
        className="knob"
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        title={`${label}: ${percent}%`}
        style={{ '--turn': `${-135 + value * 270}deg` } as React.CSSProperties}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId)
          drag.current = { y: event.clientY, value }
        }}
        onPointerMove={(event) => {
          if (drag.current) setKnob(index, drag.current.value + (drag.current.y - event.clientY) / 160)
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        onDoubleClick={() => resetKnob(index)}
        onWheel={(event) => setKnob(index, value - Math.sign(event.deltaY) * 0.04)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowUp' || event.key === 'ArrowRight') {
            event.preventDefault()
            setKnob(index, value + 0.05)
          } else if (event.key === 'ArrowDown' || event.key === 'ArrowLeft') {
            event.preventDefault()
            setKnob(index, value - 0.05)
          }
        }}
      >
        <i />
      </div>
      <small>{label}</small>
    </div>
  )
}

function Wheel({ kind }: { kind: 'bend' | 'mod' }) {
  const value = useStore((s) => s[kind])
  const ref = useRef<HTMLDivElement>(null)
  const apply = (next: number) => {
    set(kind === 'bend' ? { bend: next } : { mod: next })
    if (kind === 'bend') audio().setBend(next)
    else audio().setMod(next)
  }
  const fromPointer = (event: ReactPointerEvent) => {
    const box = ref.current!.getBoundingClientRect()
    const up = 1 - Math.min(1, Math.max(0, (event.clientY - box.top) / box.height))
    apply(kind === 'bend' ? up * 2 - 1 : up)
  }
  const position = kind === 'bend' ? (value + 1) / 2 : value
  return (
    <div
      ref={ref}
      className="wheel"
      role="slider"
      aria-label={kind === 'bend' ? 'Pitch' : 'Modulation'}
      aria-valuenow={Math.round(value * 100)}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId)
        fromPointer(event)
        signal('wheel')
      }}
      onPointerMove={(event) => event.buttons === 1 && fromPointer(event)}
      // The pitch wheel is sprung on the hardware: it returns to centre when released.
      onPointerUp={() => kind === 'bend' && apply(0)}
      onPointerCancel={() => kind === 'bend' && apply(0)}
    >
      <i style={{ bottom: `calc(${position} * (100% - 14px))` }} />
      <small>{kind === 'bend' ? 'PITCH' : 'MOD'}</small>
    </div>
  )
}

function Display() {
  const t = useT()
  const lcd = useStore((s) => s.lcd)
  const pro = useStore((s) => s.mode === 'pro')
  const scaleOn = useStore((s) => s.scaleOn)
  const chordOn = useStore((s) => s.chordOn)
  const arpOn = useStore((s) => s.arpOn)
  const padMode = useStore((s) => s.padMode)
  const octave = useStore((s) => s.octave)
  const key = useStore((s) => s.key)
  const scale = useStore((s) => s.scale)
  const bpm = useStore((s) => s.bpm)
  const chordType = useStore((s) => s.chordType)
  const inversion = useStore((s) => s.inversion)
  const nonScale = useStore((s) => s.nonScale)
  return (
    <div className="display-block">
      <div className="lcd" aria-live="polite">
        <div className="badges">
          <span className={scaleOn ? 'on scale' : ''}>SCALE</span>
          <span className={chordOn ? 'on chord' : ''}>CHORD</span>
          <span className={arpOn ? 'on arp' : ''}>ARP</span>
          {padMode !== 'Notes' && <span className="on pad-mode">PADS {padMode.toUpperCase()}</span>}
          <span className="oct">OCT {octave > 0 ? '+' : ''}{octave}</span>
        </div>
        <div className="big">{lcd.big || t('idleDisplay')}</div>
        <div className="sub">{lcd.sub || `${NOTE_NAMES[key]} ${scale} · ${bpm} BPM`}</div>
      </div>
      <div className="selectors">
        <label>
          {t('keyLabel')}
          <select value={key} onChange={(e) => set({ key: Number(e.target.value) })}>
            {NOTE_NAMES.map((name, i) => <option key={name} value={i}>{name}</option>)}
          </select>
        </label>
        <label>
          {t('scaleLabel')}
          <select id="scale-select" value={scale} onChange={(e) => set({ scale: e.target.value as ScaleId })}>
            {SCALE_IDS.map((id) => <option key={id}>{id}</option>)}
          </select>
        </label>
        <label>
          {t('chordLabel')}
          <select id="chord-type" value={chordType} onChange={(e) => set({ chordType: e.target.value as ChordType })}>
            {CHORD_TYPES.map((type) => <option key={type}>{type}</option>)}
          </select>
        </label>
        {pro && (
          <>
            <label>
              {t('inversion')}
              <select value={inversion} onChange={(e) => set({ inversion: Number(e.target.value) })}>
                {['None', '1st', '2nd', '3rd'].map((name, i) => <option key={name} value={i}>{name}</option>)}
              </select>
            </label>
            <label>
              {t('nonScale')}
              <select value={nonScale} onChange={(e) => set({ nonScale: e.target.value as 'Trans' | 'Igno' })}>
                <option>Trans</option>
                <option>Igno</option>
              </select>
            </label>
          </>
        )}
      </div>
    </div>
  )
}

/**
 * With an MPK connected the device owns these settings and the app cannot change them, so the
 * buttons become indicators. SCALE, CHORD, BANK and SHIFT mirror what the device reports;
 * ARP, LATCH, NOTE REPEAT and FULL LEVEL are never reported, so they are shown disabled.
 */
function Buttons() {
  const t = useT()
  const connected = useStore((s) => s.inputs.length > 0)
  const scaleOn = useStore((s) => s.scaleOn)
  const chordOn = useStore((s) => s.chordOn)
  const arpOn = useStore((s) => s.arpOn)
  const latch = useStore((s) => s.latch)
  const noteRepeat = useStore((s) => s.noteRepeat)
  const fullLevel = useStore((s) => s.fullLevel)
  const bank = useStore((s) => s.bank)
  const shift = useStore((s) => s.shift)
  const octave = useStore((s) => s.octave)
  const toggle = (label: string, on: boolean, onClick: () => void, extra = '', reported = true) => {
    if (!connected) {
      return (
        <button type="button" className={`hw-button${on ? ' on' : ''} ${extra}`} aria-pressed={on} onClick={onClick}>
          {label}
        </button>
      )
    }
    const lit = reported && on
    return (
      <button type="button" className={`hw-button readonly${lit ? ' on' : ''} ${extra}`} aria-pressed={lit} disabled={!reported} tabIndex={-1}>
        {label}
      </button>
    )
  }
  return (
    <div className="buttons">
      {toggle(t('scale'), scaleOn, () => { set({ scaleOn: !scaleOn }); signal('scale') }, 'scale')}
      {toggle(t('chord'), chordOn, () => { set({ chordOn: !chordOn }); signal('chord') }, 'chord')}
      {toggle(t('arp'), arpOn, () => setArp(!arpOn), 'arp', false)}
      {toggle(t('latch'), latch, () => setLatch(!latch), '', false)}
      {toggle(t('noteRepeat'), noteRepeat, () => runAction('noteRepeat'), '', false)}
      {toggle(t('fullLevel'), fullLevel, () => runAction('fullLevel'), '', false)}
      {toggle(`${t('bank')} ${bank ? 'B' : 'A'}`, bank === 1, () => runAction('bank'))}
      {toggle(t('shift'), shift, () => set({ shift: !shift }), 'shift')}
      {!connected && (
        <>
          <button type="button" className="hw-button" onClick={() => setOctave(octave - 1)}>{t('octave')} −</button>
          <button type="button" className="hw-button" onClick={() => setOctave(octave + 1)}>{t('octave')} +</button>
        </>
      )}
      {connected && <p className="buttons-note">{t('buttonsReadOnly')}</p>}
    </div>
  )
}

interface ControllerProps {
  targetPitchClasses?: number[]
  targetPads?: number[]
}

/** The on-screen MPK: every control works with the mouse and mirrors what the hardware sends. */
export function Controller({ targetPitchClasses, targetPads }: ControllerProps = {}) {
  const t = useT()
  const shift = useStore((s) => s.shift)
  return (
    <section className="controller" aria-label="MPK mini IV">
      <div className="deck">
        <Buttons />
        <Display />
        <Pads targetPads={targetPads} />
        <div className="knobs">
          {KNOBS.map((id, index) => <Knob key={id} index={index} />)}
        </div>
      </div>
      {shift && <p className="shift-hint">{t('shiftHint')}</p>}
      <div className="keybed">
        <div className="wheels">
          <Wheel kind="bend" />
          <Wheel kind="mod" />
        </div>
        <Keyboard targetPitchClasses={targetPitchClasses} />
      </div>
    </section>
  )
}
