import { useRef, type PointerEvent as ReactPointerEvent } from 'react'
import { KEY_CAPS } from '../App'
import { KNOB_LABELS, SHIFT_PADS, STRINGS, useT } from '../i18n/strings'
import { CHORD_TYPES, KEY_MAPS, NOTE_NAMES, noteName, pitchClass, SCALE_IDS, scalePitchClasses, SOLFEGE, type ChordType, type KeyMap, type ScaleId } from '../core/theory'
import { padNameOf } from '../audio/sounds'
import { audio, grooveTrackName, keyDown, selectGrooveTrack, keyUp, knobPosition, padDown, padUp, resetKnob, runAction, setArp, setKnob, setLatch, setModWheel, setOctave, signal, stepToBar, syncGrooveKnobs } from '../state/performer'
import { padPlayOf, stepBarOf } from '../state/padLook'
import { armedTrack, drumTrack, grooveKnobIndex, KNOBS, knobValue, loopBeats, pluginKnob, set, useStore } from '../state/store'
import { useDeviceOwnsKey, useDeviceOwnsKeys } from './hardware'
import { DeviceOwned, Info } from './Info'
import { usePadColors, usePadNames } from './pads'
import { CHORD_ROLE_COLORS, cssColor } from '../core/display'
import { paramLabel } from '../core/plugins'

const LOW = 48
const HIGH = 72
const BLACK = new Set([1, 3, 6, 8, 10])
const KEY_MAP_LABELS = { snap: 'keyMapSnap', white: 'keyMapWhite', chromatic: 'keyMapChromatic', follow: 'keyMapFollow' } as const satisfies Record<KeyMap, string>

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
  const connected = useStore((s) => s.inputs.length > 0)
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
        {!connected && marks && KEY_CAPS[note] && <kbd className="keycap" aria-hidden="true">{KEY_CAPS[note]}</kbd>}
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
  const colors = usePadColors()
  const names = usePadNames()
  const chordOn = useStore((s) => s.chordOn)
  const scaleOn = useStore((s) => s.scaleOn)
  const play = useStore(padPlayOf)
  // Lessons always use drum pads, and in Groove the pads are steps.
  const fixedPads = useStore((s) => s.view === 'learn' || s.view === 'groove')
  const t = useT()
  // While SHIFT is held the hardware lights the pad of each mode that is on.
  const flags: Record<number, boolean> = { 4: chordOn, 6: scaleOn }
  const stepPads = play === 'steps' || play === 'groove'
  const page = useStore((s) => s.groovePage)
  const connected = useStore((s) => s.inputs.length > 0)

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
    <div className="pad-area">
      {!fixedPads && (
        <div className="segmented pad-play" role="group" aria-label={t('padModeLabel')}>
          <button type="button" aria-pressed={play === 'drums'} onClick={() => set({ padPlay: 'drums' })}>{t('padModeDrums')}</button>
          <button type="button" aria-pressed={play === 'chords'} title={t('padModeChordsHint')} onClick={() => set({ padPlay: 'chords' })}>{t('padModeChords')}</button>
          <button type="button" aria-pressed={play === 'steps'} title={t('padModeStepsHint')} onClick={() => set({ padPlay: 'steps' })}>{t('padModeSteps')}</button>
        </div>
      )}
      <div className={`pads${shift ? ' shifted' : ''}${stepPads ? ' steps' : ''}`}>
        {[4, 5, 6, 7, 0, 1, 2, 3].map((slot) => {
          const index = bank * 8 + slot
          return (
            <button
              key={slot}
              type="button"
              className={`pad${active.includes(index) && !stepPads ? ' lit' : ''}${stepPads && names[index] ? ' step-on' : ''}${shift && flags[slot] ? ' on' : ''}${targetPads.includes(index) ? ' target' : ''}`}
              data-pad={index}
              style={{ '--pad': colors[index] } as React.CSSProperties}
              onPointerDown={(event) => {
                event.preventDefault()
                if (shift) return shiftFunction(slot)
                event.currentTarget.setPointerCapture(event.pointerId)
                padDown(index, velocityFromBox(event.currentTarget, event.clientY))
              }}
              onPointerUp={() => padUp(index)}
              onPointerCancel={() => padUp(index)}
            >
              <b className={!connected ? 'keycap-pad' : undefined}>{slot + 1}</b>
              <span>{shift ? SHIFT_PADS[lang][slot] : names[index]}</span>
            </button>
          )
        })}
      </div>
      {play === 'steps' && <StepControls />}
      {play === 'groove' && (
        <div className="pad-legend">
          {t('grooveSteps')} {page * 16 + 1}-{page * 16 + 16}
          <Info text={t('groovePadsInfo')} label={t('grooveSteps')} />
        </div>
      )}
      {play === 'chords' && (
        <p className="pad-legend">
          <i style={{ background: cssColor(CHORD_ROLE_COLORS.tonic) }} />{t('chordTonic')}
          <i style={{ background: cssColor(CHORD_ROLE_COLORS.subdominant) }} />{t('chordSubdominant')}
          <i style={{ background: cssColor(CHORD_ROLE_COLORS.dominant) }} />{t('chordDominant')}
        </p>
      )}
    </div>
  )
}

/** Step edit: which drum sound the steps show, and which bar of the loop. */
function StepControls() {
  const t = useT()
  const kit = useStore((s) => drumTrack(s).sound)
  const samples = useStore((s) => s.sampleNames)
  const stepPad = useStore((s) => s.stepPad)
  // A kit from the sound folder names its pads once main's scan arrives.
  useStore((s) => s.userSounds)
  const bar = useStore(stepBarOf)
  const bars = useStore((s) => loopBeats(s) / 4)
  const bank = useStore((s) => s.bank)
  return (
    <div className="step-controls">
      <select aria-label={t('stepSound')} value={stepPad} onChange={(e) => set({ stepPad: Number(e.target.value) })}>
        {Array.from({ length: 16 }, (_, pad) => <option key={pad} value={pad}>{padNameOf(kit, pad, samples)}</option>)}
      </select>
      <button type="button" aria-label={t('stepBarPrev')} onClick={() => stepToBar(-1)}>‹</button>
      <span className="mono">{t('stepBar').replace('{bar}', String(bar + 1)).replace('{bars}', String(bars))}</span>
      <button type="button" aria-label={t('stepBarNext')} onClick={() => stepToBar(1)}>›</button>
      <small>{t(bank ? 'stepBankB' : 'stepBankA')}</small>
    </div>
  )
}

/** Which layer the knobs are turning, since each layer keeps its own. */
function KnobsTarget() {
  const t = useT()
  const target = useStore((s) =>
    s.view === 'groove' ? grooveTrackName(s, grooveKnobIndex(s)) : `${STRINGS[s.lang].layer} ${s.tracks.filter((track) => track.kind === 'keys').indexOf(armedTrack(s)) + 1}`,
  )
  return (
    <div className="knobs-target">
      {t('knobsFor')} <b>{target}</b>
      <Info text={t('knobsInfo')} label={t('knobsFor')} />
    </div>
  )
}

function Knob({ index, showValue = false }: { index: number; showValue?: boolean }) {
  const value = useStore((s) => knobValue(s, index))
  const lang = useStore((s) => s.lang)
  // On a layer playing a plugin, the knob may drive one of its parameters: its name and the plugin's text show then.
  const param = useStore((s) => pluginKnob(s, index)?.param ?? null)
  const drag = useRef<{ y: number; value: number } | null>(null)
  const label = param ? paramLabel(param) : KNOB_LABELS[KNOBS[index]][lang]
  const percent = Math.round(value * 100)
  const shown = param?.text || `${percent}%`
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
        aria-valuetext={shown}
        title={`${param ? param.title || label : label}: ${shown}`}
        style={{ '--turn': `${-135 + value * 270}deg`, '--pct': `${value * 100}%` } as React.CSSProperties}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId)
          drag.current = { y: event.clientY, value: knobPosition(index) }
        }}
        onPointerMove={(event) => {
          if (drag.current) setKnob(index, drag.current.value + (drag.current.y - event.clientY) / 160)
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        onDoubleClick={() => resetKnob(index)}
        onWheel={(event) => setKnob(index, knobPosition(index) - Math.sign(event.deltaY) * 0.04)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowUp' || event.key === 'ArrowRight') {
            event.preventDefault()
            setKnob(index, knobPosition(index) + 0.05)
          } else if (event.key === 'ArrowDown' || event.key === 'ArrowLeft') {
            event.preventDefault()
            setKnob(index, knobPosition(index) - 0.05)
          }
        }}
      >
        <i />
      </div>
      <small className={param ? 'param' : undefined}>{label}</small>
      <span className={`knob-value mono${showValue ? '' : ' compact'}`}>{shown}</span>
    </div>
  )
}

/**
 * Groove's knobs, in place of the keyboard: one dense row with the track and part they act on, then all eight with what
 * each one does and where it stands. Each track, drums included, has its own knobs in each part; sync copies them from
 * this part to the others.
 */
function KnobStrip() {
  const t = useT()
  // Joined, so the selector returns the same value while the names stay the same.
  const names = useStore((s) => s.groove.tracks.map((_, index) => grooveTrackName(s, index)).join('\n')).split('\n')
  const target = useStore(grooveKnobIndex)
  const part = useStore((s) => s.groove.parts[s.groove.part]?.name ?? '')
  const single = useStore((s) => s.groove.parts.length < 2)
  return (
    <div className="knob-strip">
      <div className="knob-strip-head">
        <span>{t('knobsFor')}</span>
        <div className="segmented" role="group" aria-label={t('knobsFor')}>
          {names.map((name, index) => (
            <button key={index} type="button" aria-pressed={index === target} onClick={() => selectGrooveTrack(index)}>{name}</button>
          ))}
        </div>
        <span className="knob-strip-part">{t('grooveKnobsPart')} <b>{part}</b></span>
        <button type="button" className="small" title={t('grooveSyncTrackTitle')} disabled={single} onClick={() => syncGrooveKnobs('track')}>{t('grooveSyncTrack')}</button>
        <button type="button" className="small" title={t('grooveSyncAllTitle')} disabled={single} onClick={() => syncGrooveKnobs('all')}>{t('grooveSyncAll')}</button>
        <Info text={t('grooveKnobsInfo')} label={t('knobsFor')} />
      </div>
      <div className="knob-strip-row">
        {KNOBS.map((id, index) => <Knob key={id} index={index} showValue />)}
      </div>
    </div>
  )
}

function Wheel({ kind }: { kind: 'bend' | 'mod' }) {
  const t = useT()
  const value = useStore((s) => s[kind])
  const ref = useRef<HTMLDivElement>(null)
  const apply = (next: number) => {
    // The mod wheel goes through the performer, so a track's wheel effect gets it instead of vibrato.
    if (kind === 'mod') return setModWheel(next)
    set({ bend: next })
    audio().setBend(next)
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
      tabIndex={0}
      aria-label={t(kind === 'bend' ? 'pitchWheel' : 'modWheel')}
      aria-valuemin={kind === 'bend' ? -100 : 0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value * 100)}
      aria-valuetext={`${Math.round(value * 100)}%`}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId)
        fromPointer(event)
        signal('wheel')
      }}
      onPointerMove={(event) => event.buttons === 1 && fromPointer(event)}
      // The pitch wheel is sprung on the hardware: it returns to centre when released.
      onPointerUp={() => kind === 'bend' && apply(0)}
      onPointerCancel={() => kind === 'bend' && apply(0)}
      onKeyDown={(event) => {
        const min = kind === 'bend' ? -1 : 0
        const step = 0.05
        if (event.key === 'ArrowUp' || event.key === 'ArrowRight') {
          event.preventDefault()
          apply(Math.min(1, value + step))
          signal('wheel')
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowLeft') {
          event.preventDefault()
          apply(Math.max(min, value - step))
          signal('wheel')
        } else if (event.key === 'Home') {
          event.preventDefault()
          apply(min)
        } else if (event.key === 'End') {
          event.preventDefault()
          apply(1)
        } else if (event.key === '0' && kind === 'bend') {
          event.preventDefault()
          apply(0)
        }
      }}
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
  const groove = useStore((s) => s.view === 'groove')
  const padMode = useStore((s) => s.padMode)
  const octave = useStore((s) => s.octave)
  const key = useStore((s) => s.key)
  const scale = useStore((s) => s.scale)
  const bpm = useStore((s) => s.bpm)
  const chordType = useStore((s) => s.chordType)
  const inversion = useStore((s) => s.inversion)
  const nonScale = useStore((s) => s.nonScale)
  const keyMap = useStore((s) => s.keyMap)
  const locked = useDeviceOwnsKeys()
  const keyLocked = useDeviceOwnsKey()
  return (
    <div className="display-block">
      <div className="lcd" aria-live="polite">
        <div className="badges">
          <span className={scaleOn ? 'on scale' : ''}>SCALE</span>
          <span className={chordOn ? 'on chord' : ''}>CHORD</span>
          {!groove && <span className={arpOn ? 'on arp' : ''}>ARP</span>}
          {padMode !== 'Notes' && <span className="on pad-mode">PADS {padMode.toUpperCase()}</span>}
          <span className="oct">OCT {octave > 0 ? '+' : ''}{octave}</span>
        </div>
        <div className="big">{lcd.big || t('idleDisplay')}</div>
        <div className="sub">{lcd.sub || `${NOTE_NAMES[key]} ${scale} · ${bpm} BPM`}</div>
      </div>
      <div className="selectors">
        <label>
          {t('keyLabel')}
          <select disabled={keyLocked} value={key} onChange={(e) => set({ key: Number(e.target.value) })}>
            {NOTE_NAMES.map((name, i) => <option key={name} value={i}>{name}</option>)}
          </select>
        </label>
        <label>
          {t('scaleLabel')}
          <select id="scale-select" disabled={keyLocked} value={scale} onChange={(e) => set({ scale: e.target.value as ScaleId })}>
            {SCALE_IDS.map((id) => <option key={id}>{id}</option>)}
          </select>
        </label>
        <label>
          {t('keyMapLabel')}
          <select id="key-map" value={keyMap} onChange={(e) => set({ keyMap: e.target.value as KeyMap })}>
            {KEY_MAPS.map((map) => <option key={map} value={map}>{t(KEY_MAP_LABELS[map])}</option>)}
          </select>
        </label>
        <Info text={t('keyMapInfo')} label={t('keyMapLabel')} />
        <label>
          {t('chordLabel')}
          <select id="chord-type" disabled={locked} value={chordType} onChange={(e) => set({ chordType: e.target.value as ChordType })}>
            {CHORD_TYPES.map((type) => <option key={type}>{type}</option>)}
          </select>
        </label>
        {pro && (
          <>
            <label>
              {t('inversion')}
              <select disabled={locked} value={inversion} onChange={(e) => set({ inversion: Number(e.target.value) })}>
                {(['inversionNone', 'inversion1', 'inversion2', 'inversion3'] as const).map((name, i) => <option key={name} value={i}>{t(name)}</option>)}
              </select>
            </label>
            <label>
              {t('nonScale')}
              <select disabled={locked} value={nonScale} onChange={(e) => set({ nonScale: e.target.value as 'Trans' | 'Igno' })}>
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
  const keysLocked = useDeviceOwnsKeys()
  const keyLocked = useDeviceOwnsKey()
  // One mark for the whole controller: the buttons, and the key settings beside them when the MPK owns those too.
  const ownedText = [t('buttonsReadOnly'), ...(keysLocked ? [t(keyLocked ? 'keySettingsOnDevice' : 'keySettingsChordPads')] : [])].join(' ')
  const scaleOn = useStore((s) => s.scaleOn)
  const chordOn = useStore((s) => s.chordOn)
  const arpOn = useStore((s) => s.arpOn)
  // Groove's keys skip the arpeggiator, so its buttons are left out there.
  const groove = useStore((s) => s.view === 'groove')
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
      {!groove && toggle(t('arp'), arpOn, () => setArp(!arpOn), 'arp', false)}
      {!groove && toggle(t('latch'), latch, () => setLatch(!latch), '', false)}
      {toggle(t('noteRepeat'), noteRepeat, () => runAction('noteRepeat'), '', false)}
      {toggle(t('fullLevel'), fullLevel, () => runAction('fullLevel'), '', false)}
      {toggle(`${t('bank')} ${bank ? 'B' : 'A'}`, bank === 1, () => runAction('bank'))}
      {toggle(t('shift'), shift, () => set({ shift: !shift }), 'shift')}
      {!connected && (
        <>
          <button type="button" className="hw-button" onClick={() => setOctave(octave - 1)} title={`${t('octave')} − (Z)`}>
            {t('octave')} − <kbd className="inline-kbd">Z</kbd>
          </button>
          <button type="button" className="hw-button" onClick={() => setOctave(octave + 1)} title={`${t('octave')} + (X)`}>
            {t('octave')} + <kbd className="inline-kbd">X</kbd>
          </button>
        </>
      )}
      {connected && (
        <span className="owned-slot buttons-owned">
          <DeviceOwned label={t('mpkOwned')} text={ownedText} />
        </span>
      )}
    </div>
  )
}

interface ControllerProps {
  targetPitchClasses?: number[]
  targetPads?: number[]
  /** Groove: the knobs in a wide strip with their values, and no keyboard. */
  knobStrip?: boolean
}

/** The on-screen MPK: every control works with the mouse and mirrors what the hardware sends. */
export function Controller({ targetPitchClasses, targetPads, knobStrip = false }: ControllerProps = {}) {
  const t = useT()
  const shift = useStore((s) => s.shift)
  return (
    <section className={`controller${knobStrip ? ' with-strip' : ''}`} aria-label="MPK mini IV">
      <div className="deck">
        <Buttons />
        <Display />
        <Pads targetPads={targetPads} />
        {!knobStrip && (
          <div className="knobs">
            <KnobsTarget />
            {KNOBS.map((id, index) => <Knob key={id} index={index} />)}
          </div>
        )}
      </div>
      {shift && <p className="shift-hint">{t('shiftHint')}</p>}
      {knobStrip ? <KnobStrip /> : (
        <div className="keybed">
          <div className="wheels">
            <Wheel kind="bend" />
            <Wheel kind="mod" />
          </div>
          <Keyboard targetPitchClasses={targetPitchClasses} />
        </div>
      )}
    </section>
  )
}
