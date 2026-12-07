import { useId } from 'react'
import { useT } from '../i18n/strings'
import { WHEEL_MODES, wheelOf, type WheelMode } from '../core/wheelFx'
import { MIDI_OUT_MODES, midiOutPorts, trackFx, type MidiOut, type MidiOutMode } from '../core/midiOut'
import { focusWheelTarget, previewWheel, setModWheel } from '../state/performer'
import { useStore } from '../state/store'

const WHEEL_LABELS = { mod: 'wheelMod', strum: 'wheelStrum', swell: 'wheelSwell', shimmer: 'wheelShimmer', density: 'wheelDensity', stutter: 'wheelStutter' } as const
const WHEEL_INFO = {
  mod: 'wheelInfoMod', strum: 'wheelInfoStrum', swell: 'wheelInfoSwell', shimmer: 'wheelInfoShimmer', density: 'wheelInfoDensity', stutter: 'wheelInfoStutter',
} as const satisfies Record<WheelMode, string>
const MIDI_OUT_LABELS = { external: 'midiOutExternal', both: 'midiOutBoth' } as const satisfies Record<MidiOutMode, string>
const CHANNELS = Array.from({ length: 16 }, (_, i) => i + 1)

type Props = {
  /** The track's name, for the panel's title. */
  name: string
  track: { wheel?: WheelMode; midiOut?: MidiOut }
  /** Keys layers and Groove synth tracks have a wheel effect; drum tracks only MIDI out. */
  wheel?: { target: { layer: string } | { groove: number }; onChange: (mode: WheelMode) => void }
  onMidiOut: (out: MidiOut | undefined) => void
}

/**
 * A track's effects button and its panel: what the mod wheel does there, with an on-screen amount and a held preview
 * so it works without a keyboard, and where the notes also go as MIDI. The button lights when either is in use.
 */
export function TrackFx({ name, track, wheel, onMidiOut }: Props) {
  const t = useT()
  const id = useId()
  const anchor = `--fx${id.replace(/:/g, '')}`
  const state = trackFx(track)
  const summary = [
    state.wheel && `${t('wheelMode')}: ${t(WHEEL_LABELS[state.wheel])}`,
    track.midiOut && `${t('midiOut')}: ${track.midiOut.port} · ${t('midiOutChannel')} ${track.midiOut.channel} · ${t(MIDI_OUT_LABELS[track.midiOut.mode])}`,
  ].filter(Boolean).join('\n')
  const label = `${t('trackFx')} · ${name}`
  return (
    <>
      <button
        type="button"
        className={`track-fx${state.wheel ? ' fx-wheel' : ''}${state.midi ? ` fx-midi-out fx-${state.midi}` : ''}`}
        popoverTarget={id}
        aria-label={label}
        title={`${label}\n${summary || t('trackFxNone')}`}
        style={{ anchorName: anchor } as React.CSSProperties}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3 2v12M8 2v12M13 2v12" />
          <rect x="1" y="8.5" width="4" height="3" rx="1" />
          <rect x="6" y="3.5" width="4" height="3" rx="1" />
          <rect x="11" y="6.5" width="4" height="3" rx="1" />
        </svg>
      </button>
      <div
        id={id}
        popover="auto"
        className="fx-panel"
        aria-label={label}
        style={{ positionAnchor: anchor } as React.CSSProperties}
        onToggle={(event) => {
          if (event.newState === 'open') {
            // The wheel acts on the track live keys play: opening its panel makes it that track.
            if (wheel) focusWheelTarget(wheel.target)
          } else previewWheel(false)
        }}
      >
        <header>
          <strong>{name}</strong>
          <span>{t('trackFx')}</span>
          <button type="button" className="fx-close" popoverTarget={id} popoverTargetAction="hide" aria-label={t('closePanel')} title={t('closePanel')}>×</button>
        </header>
        {wheel && <WheelSection value={wheelOf(track)} name={`${id}-wheel`} wheel={wheel} />}
        <MidiOutSection value={track.midiOut} onChange={onMidiOut} />
      </div>
    </>
  )
}

function WheelSection({ value, name, wheel }: { value: WheelMode; name: string; wheel: NonNullable<Props['wheel']> }) {
  const t = useT()
  const mod = useStore((s) => s.mod)
  const choose = (mode: WheelMode) => {
    if (mode !== value) wheel.onChange(mode)
    focusWheelTarget(wheel.target)
    // An effect with the wheel all the way down does nothing: start it halfway so the choice is heard at once.
    if (mode !== 'mod' && mod === 0) setModWheel(0.5)
  }
  const hold = (down: boolean) => {
    if (down) focusWheelTarget(wheel.target)
    previewWheel(down)
  }
  return (
    <section>
      <h4>{t('wheelMode')}</h4>
      <div className="fx-modes" role="radiogroup" aria-label={t('wheelMode')}>
        {WHEEL_MODES.map((mode) => (
          <label key={mode} className={mode === value ? 'on' : ''}>
            <input type="radio" name={name} value={mode} checked={mode === value} onChange={() => choose(mode)} />
            <b>{t(WHEEL_LABELS[mode])}</b>
            <small>{t(WHEEL_INFO[mode])}</small>
          </label>
        ))}
      </div>
      <div className="fx-amount">
        <label>
          <span>{t('wheelAmount')}</span>
          <input type="range" min={0} max={1} step={0.01} value={mod} onChange={(e) => setModWheel(Number(e.target.value))} />
          <output className="mono">{Math.round(mod * 100)}%</output>
        </label>
        <button
          type="button"
          className="fx-try"
          onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); hold(true) }}
          onPointerUp={() => hold(false)}
          onPointerCancel={() => hold(false)}
          onKeyDown={(event) => { if ((event.key === ' ' || event.key === 'Enter') && !event.repeat) { event.preventDefault(); hold(true) } }}
          onKeyUp={(event) => { if (event.key === ' ' || event.key === 'Enter') hold(false) }}
          onBlur={() => hold(false)}
        >
          {t('wheelTry')}
        </button>
      </div>
      <p className="hint">{t('wheelAmountHint')} {t('wheelLiveOnly')}</p>
    </section>
  )
}

/**
 * Where the track also sends its notes: a connected output (not the MPK's control ports), its channel, and whether
 * the app still sounds it. A saved port that is not connected stays chosen and is marked so.
 */
function MidiOutSection({ value, onChange }: { value: MidiOut | undefined; onChange: (out: MidiOut | undefined) => void }) {
  const t = useT()
  const ports = midiOutPorts(useStore((s) => s.outputs))
  const missing = value && !ports.some((port) => port.name === value.port)
  return (
    <section>
      <h4>{t('midiOut')}</h4>
      {ports.length === 0 && !value ? (
        <p className="hint">{t('midiOutNoPorts')}</p>
      ) : (
        <div className="fx-midi">
          <label>
            <span>{t('midiOutPort')}</span>
            <select
              value={value?.port ?? ''}
              onChange={(e) => onChange(e.target.value ? { port: e.target.value, channel: value?.channel ?? 1, mode: value?.mode ?? 'both' } : undefined)}
            >
              <option value="">{t('midiOutNone')}</option>
              {ports.map((port) => <option key={port.id} value={port.name}>{port.name}</option>)}
              {missing && <option value={value.port}>{`${value.port} (${t('midiOutMissing')})`}</option>}
            </select>
          </label>
          <label>
            <span>{t('midiOutChannel')}</span>
            <select disabled={!value} value={value?.channel ?? 1} onChange={(e) => value && onChange({ ...value, channel: Number(e.target.value) })}>
              {CHANNELS.map((channel) => <option key={channel} value={channel}>{channel}</option>)}
            </select>
          </label>
          <div className="fx-plays" role="group" aria-label={t('midiOutPlays')}>
            <span>{t('midiOutPlays')}</span>
            <div className="segmented">
              {MIDI_OUT_MODES.map((mode) => (
                <button
                  key={mode} type="button" disabled={!value} aria-pressed={value?.mode === mode} className={value?.mode === mode ? 'on' : ''}
                  onClick={() => value && value.mode !== mode && onChange({ ...value, mode })}
                >
                  {t(MIDI_OUT_LABELS[mode])}
                </button>
              ))}
            </div>
          </div>
          {value?.mode === 'external' && <p className="hint fx-warn">{t('midiOutSilent')}</p>}
        </div>
      )}
      {(ports.length > 0 || value) && <p className="hint">{t('midiOutHint')}</p>}
    </section>
  )
}
