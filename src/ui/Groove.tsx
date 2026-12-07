import { useEffect, useRef } from 'react'
import { CATEGORIES, INSTRUMENTS, kitById, KITS, padNames, soundName } from '../audio/sounds'
import { cssColor } from '../core/display'
import { isPluginSound, pickerTabs, pluginSound } from '../core/plugins'
import { userSound } from '../core/userSounds'
import { MAX_RATCHET } from '../core/grooveSteps'
import { automatedKnobsOf } from '../core/automation'
import { GROOVE_LENGTHS, GROOVE_STEPS, MAX_GROOVE_TRACKS, MAX_PARTS, MAX_REPEATS, MAX_SLOTS, PAGE_STEPS, partLength, songSteps, stepsOf, trackLength, heldNotes, sharedNotes, grooveSolo, grooveTrackSilent, type GrooveStep } from '../core/groove'
import { noteLabel } from '../core/theory'
import { KNOB_LABELS, useT } from '../i18n/strings'
import { grooveTrackColor } from '../state/padLook'
import {
  addGroovePart, addGrooveTrackOf, clearGrooveAutomation, toggleGrooveAutomation, generateGroovePart, generateGrooveTrack, mutateGrooveTrack, clearGrooveStep, removeGrooveTrackAt, clearGrooveTrack, editGrooveSong, grooveCell, grooveNow, grooveTrackName, removeGroovePart,
  renameGroovePart, setGrooveMidiOut, setGrooveWheel, selectGroovePart, selectGrooveSound, selectGrooveTrack, setGrooveDrumPad, setGrooveKit, setGrooveLength, setGrooveMode,
  pickGrooveStep, setGrooveStepOptions, setGrooveTrackLength, setGrooveTrackSwing, setGroovePage, showGroovePage, toggleGrooveFollow, toggleGrooveMute, toggleGrooveSolo, toggleGrooveSplit,
} from '../state/performer'
import { AddMenu } from './AddMenu'
import { Info } from './Info'
import { TrackFx } from './TrackFx'
import { PluginEditorButton, PluginWarning } from './PluginWarning'
import { grooveKnobs, KNOBS, set, useStore } from '../state/store'
import { Controller } from './Controller'

const STEPS_PER_BEAT = 4

/**
 * A synth track's instrument, or with `kits` the Groove kit, from the libraries the setting shows. A sound from a
 * hidden library stays listed while chosen.
 */
function SoundSelect({ sound, onChange, kits = false, label, channelId }: {
  sound: string
  onChange: (sound: string) => void
  kits?: boolean
  label?: string
  /** The engine channel playing the sound, whose plugin may name its selected program. */
  channelId: string
}) {
  const t = useT()
  const library = useStore((s) => s.library)
  const plugins = useStore((s) => s.plugins)
  const program = useStore((s) => (isPluginSound(sound) ? s.pluginParams[channelId]?.program ?? null : null))
  const userSounds = useStore((s) => s.userSounds)
  const mine = userSounds.filter((item) => (item.kind === 'kit') === kits)
  // The chosen plugin's entry carries its selected program, as the loop's layers show it.
  const withProgram = (value: string, name: string) => (program && value === sound ? `${name} · ${program}` : name)
  const tabs = pickerTabs(library, plugins.length)
  const own = tabs.includes('own') || !isPluginSound(sound)
  const external = tabs.includes('external') ? plugins : []
  const missing = isPluginSound(sound) && !external.some((plugin) => pluginSound(plugin.id) === sound)
  return (
    <select
      aria-label={label ?? t('chooseSound')}
      value={sound}
      title={program ? withProgram(sound, soundName(sound, plugins, t('pluginUnknown'))) : undefined}
      onChange={(e) => onChange(e.target.value)}
    >
      {own && mine.length > 0 && (
        <optgroup label={t('mySounds')}>
          {mine.map((item) => <option key={item.id} value={userSound(item.id)}>{item.name}</option>)}
        </optgroup>
      )}
      {own && kits && (
        <optgroup label={t('kits')}>
          {KITS.map((kit) => <option key={kit.id} value={kit.id}>{kit.name}</option>)}
        </optgroup>
      )}
      {own && !kits && CATEGORIES.map((category) => (
        <optgroup key={category} label={t(category)}>
          {INSTRUMENTS.filter((instrument) => instrument.category === category).map((instrument) => (
            <option key={instrument.id} value={instrument.id}>{instrument.name}</option>
          ))}
        </optgroup>
      ))}
      {(external.length > 0 || missing) && (
        <optgroup label={t('libraryExternal')}>
          {external.map((plugin) => <option key={plugin.id} value={pluginSound(plugin.id)}>{withProgram(pluginSound(plugin.id), plugin.name)}</option>)}
          {missing && <option value={sound}>{withProgram(sound, soundName(sound, plugins, t('pluginUnknown')))}</option>}
        </optgroup>
      )}
    </select>
  )
}

/** Steps the grid shows at a time: two pages, so a 64-step part is read in two halves. */
const WINDOW_STEPS = 32

/**
 * Lights the step being played and the song slot playing, outside React: they move sixteen times a bar. Asking
 * `grooveNow` each frame also moves the page and the part with the playhead while Follow is on.
 */
function usePlayhead(root: React.RefObject<HTMLDivElement | null>) {
  const playing = useStore((s) => s.playing)
  useEffect(() => {
    const clear = () => root.current?.querySelectorAll('.now').forEach((cell) => cell.classList.remove('now'))
    if (!playing) return clear
    let frame = 0
    let shown = ''
    const draw = () => {
      const at = grooveNow()
      const part = useStore.getState().groove.part
      const key = at ? `${at.part}:${at.step}:${at.slot}:${part}:${at.tracks.join(',')}` : ''
      if (key !== shown) {
        clear()
        if (at) {
          // The ruler follows the part; each row its own step, since a track may loop on fewer steps.
          if (at.part === part) {
            root.current?.querySelector(`.seq-ruler [data-step="${at.step}"]`)?.classList.add('now')
            at.tracks.forEach((step, row) => root.current?.querySelector(`[data-row="${row}"] [data-step="${step}"]`)?.classList.add('now'))
          }
          root.current?.querySelector(`[data-slot="${at.slot}"]`)?.classList.add('now')
          root.current?.querySelector(`[data-part="${at.part}"]`)?.classList.add('now')
          root.current?.querySelector(`[data-page="${Math.floor(at.step / PAGE_STEPS)}"]`)?.classList.toggle('now', at.part === part)
        }
        shown = key
      }
      frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(frame)
      clear()
    }
  }, [playing, root])
}

/** Splits steps into beats of four, the way a drum machine groups its buttons. */
const beatsOf = <T,>(items: T[]) =>
  Array.from({ length: Math.ceil(items.length / STEPS_PER_BEAT) }, (_, beat) => items.slice(beat * STEPS_PER_BEAT, (beat + 1) * STEPS_PER_BEAT))

/**
 * How a synth step joins its neighbours: `tie` when all its notes carry on from the step before (drawn as part of
 * that note, without a label), `joins` when the next step carries all of its notes on, `split` when it plays again
 * a note the step before still sounds.
 */
function linksOf(steps: (GrooveStep | null)[], length: number) {
  const tied = (step: number) => {
    const cell = steps[step]
    return Boolean(cell && step < length && heldNotes(steps, step).length === cell.notes.length)
  }
  return (step: number) => ({
    tie: tied(step),
    joins: tied(step + 1),
    split: Boolean(steps[step]?.split) && sharedNotes(steps, step).length > 0,
  })
}

/** Steps a longer synth note still holds: drawn as its tail. */
function heldSteps(steps: (GrooveStep | null)[], length: number): Set<number> {
  const held = new Set<number>()
  steps.slice(0, length).forEach((cell, step) => {
    for (let i = 1; cell && i < cell.gate; i++) held.add((step + i) % length)
  })
  return held
}

/** The parts of the song: pick one to edit, rename it, add, duplicate or delete parts. */
function PartsBar() {
  const t = useT()
  const parts = useStore((s) => s.groove.parts)
  const current = useStore((s) => s.groove.part)
  const part = parts[current]
  return (
    <div className="seq-bar seq-parts">
      <div className="seq-field">
        <span>{t('grooveParts')}</span>
        <div className="segmented part-tabs" role="group" aria-label={t('grooveParts')}>
          {parts.map((p, index) => (
            <button key={index} type="button" data-part={index} aria-pressed={index === current} onClick={() => selectGroovePart(index)}>{p.name}</button>
          ))}
        </div>
        <button type="button" className="small" title={t('grooveAddPart')} aria-label={t('grooveAddPart')} disabled={parts.length >= MAX_PARTS} onClick={() => addGroovePart(false)}>+</button>
        <button type="button" className="small" title={t('grooveCopyPart')} aria-label={t('grooveCopyPart')} disabled={parts.length >= MAX_PARTS} onClick={() => addGroovePart(true)}>⧉</button>
      </div>
      <input
        key={`${current}:${part.name}`}
        className="part-name"
        aria-label={t('grooveRenamePart')}
        title={t('grooveRenamePart')}
        defaultValue={part.name}
        maxLength={16}
        onBlur={(e) => renameGroovePart(current, e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          else if (e.key === 'Escape') {
            e.currentTarget.value = part.name
            e.currentTarget.blur()
          }
        }}
      />
      <button type="button" className="small" title={t('grooveRemovePart')} aria-label={t('grooveRemovePart')} disabled={parts.length <= 1} onClick={() => removeGroovePart(current)}>✕</button>
      <PartLength />
      <Pages />
      <span className="grow" />
      <div className="seq-field">
        <span>{t('groovePlays')}</span>
        <div className="segmented" role="group" aria-label={t('groovePlays')}>
          <ModeButton mode="part" />
          <ModeButton mode="song" />
        </div>
        <FollowButton />
        <AutomationButton />
      </div>
    </div>
  )
}

/** Whether Record also writes knob moves into the part's automation lanes. */
function AutomationButton() {
  const t = useT()
  const on = useStore((s) => s.grooveAutomation)
  return <button type="button" className={`small${on ? ' on' : ''}`} aria-pressed={on} title={t('grooveAutomationHint')} onClick={toggleGrooveAutomation}>{t('grooveAutomation')}</button>
}

/** The knobs of the picked track with lanes in the part being edited, and the button that clears them. */
function TrackAutomation({ index }: { index: number }) {
  const t = useT()
  const lang = useStore((s) => s.lang)
  const knobs = useStore((s) => automatedKnobsOf(s.groove, index, s.groove.part).join(','))
  const names = knobs ? knobs.split(',').map((knob) => KNOB_LABELS[KNOBS[Number(knob)]][lang]) : []
  // Shown only when there is something to clear: most tracks never get lanes.
  if (names.length === 0) return null
  return (
    <div className="seq-field">
      <span className="track-automation" title={t('grooveAutomationLanes')}>{t('grooveAutomationLanes')}: {names.join(' · ')}</span>
      <button type="button" className="small" title={t('grooveAutomationClearTitle')} onClick={clearGrooveAutomation}>{t('grooveAutomationClear')}</button>
    </div>
  )
}

function ModeButton({ mode }: { mode: 'part' | 'song' }) {
  const t = useT()
  const pressed = useStore((s) => s.grooveMode === mode)
  return <button type="button" aria-pressed={pressed} onClick={() => setGrooveMode(mode)}>{t(mode === 'song' ? 'grooveSong' : 'groovePart')}</button>
}

function FollowButton() {
  const t = useT()
  const follow = useStore((s) => s.grooveFollow)
  return <button type="button" className={`small${follow ? ' on' : ''}`} aria-pressed={follow} title={t('grooveFollowHint')} onClick={toggleGrooveFollow}>{t('grooveFollow')}</button>
}

/** The arrangement: the parts in the order Song plays them, each block as wide as it lasts. */
function SongLane() {
  const t = useT()
  const groove = useStore((s) => s.groove)
  const total = Math.max(1, songSteps(groove))
  return (
    <div className="song-lane">
      <div className="song-lane-head">
        <span>{t('grooveArrangement')}</span>
        <Info text={t('grooveSongInfo')} label={t('grooveArrangement')} />
      </div>
      <div className="song-slots" role="list">
        {groove.song.map((slot, index) => {
          const part = groove.parts[slot.part]
          const steps = part.length * slot.repeats
          return (
            <div
              key={index}
              role="listitem"
              data-slot={index}
              className={`song-slot${slot.part === groove.part ? ' editing' : ''}`}
              style={{ flexGrow: steps, '--hue': `${(200 + slot.part * 47) % 360}` } as React.CSSProperties}
              title={`${part.name} · ${steps / 16} ${t('bars')}`}
            >
              <button type="button" className="slot-name" onClick={() => selectGroovePart(slot.part)}>{part.name}</button>
              <div className="slot-tools">
                <button type="button" aria-label={t('grooveSlotEarlier')} title={t('grooveSlotEarlier')} disabled={index === 0} onClick={() => editGrooveSong({ move: index, delta: -1 })}>‹</button>
                <label className="slot-repeats" title={t('grooveRepeats')}>
                  ×
                  <input
                    type="number" min={1} max={MAX_REPEATS} value={slot.repeats} aria-label={`${part.name}: ${t('grooveRepeats')}`}
                    onChange={(e) => editGrooveSong({ repeat: index, repeats: Number(e.target.value) || 1 })}
                  />
                </label>
                <button type="button" aria-label={t('grooveSlotLater')} title={t('grooveSlotLater')} disabled={index === groove.song.length - 1} onClick={() => editGrooveSong({ move: index, delta: 1 })}>›</button>
                <button type="button" aria-label={t('grooveSlotRemove')} title={t('grooveSlotRemove')} disabled={groove.song.length <= 1} onClick={() => editGrooveSong({ remove: index })}>✕</button>
              </div>
            </div>
          )
        })}
        <select
          className="song-add"
          aria-label={t('grooveAddSlot')}
          title={t('grooveAddSlot')}
          value=""
          disabled={groove.song.length >= MAX_SLOTS}
          onChange={(e) => e.target.value !== '' && editGrooveSong({ add: Number(e.target.value) })}
        >
          <option value="">+ {t('grooveAddSlot')}</option>
          {groove.parts.map((part, index) => <option key={index} value={index}>{part.name}</option>)}
        </select>
      </div>
      <small className="mono song-length">{Math.round((total / 16) * 10) / 10} {t('bars')}</small>
    </div>
  )
}

/** The part's pages of 16 steps, each marked when the picked track has something on it. */
function Pages() {
  const t = useT()
  const length = useStore((s) => partLength(s.groove))
  const page = useStore((s) => s.groovePage)
  const filled = useStore((s) => {
    const steps = stepsOf(s.groove, s.grooveTrack)
    return Array.from({ length: GROOVE_STEPS / PAGE_STEPS }, (_, p) => steps.slice(p * PAGE_STEPS, (p + 1) * PAGE_STEPS).some(Boolean) ? '1' : '0').join('')
  })
  const pages = length / PAGE_STEPS
  return (
    <div className="seq-field seq-page">
      <span>{t('groovePads')}</span>
      <div className="segmented page-tabs" role="group" aria-label={t('groovePads')}>
        {Array.from({ length: pages }, (_, p) => (
          <button
            key={p} type="button" data-page={p} aria-pressed={p === page} className={filled[p] === '1' ? 'filled' : undefined}
            title={t('grooveStepsRange').replace('{from}', String(p * PAGE_STEPS + 1)).replace('{to}', String((p + 1) * PAGE_STEPS))}
            onClick={() => showGroovePage(p)}
          >
            {p * PAGE_STEPS + 1}
          </button>
        ))}
      </div>
    </div>
  )
}

/** Splits the picked step from a note held into it, or joins a split step back. */
function SplitButton({ picked, steps }: { picked: number | null; steps: (GrooveStep | null)[] }) {
  const t = useT()
  const split = picked !== null && Boolean(steps[picked]?.split)
  const usable = picked !== null && sharedNotes(steps, picked).length > 0
  return (
    <button type="button" disabled={!usable} aria-pressed={split} onClick={toggleGrooveSplit} title={t('grooveSplitInfo')}>
      {t(split ? 'grooveJoin' : 'grooveSplit')}
    </button>
  )
}

/** Chances the picker offers; a value saved outside them is listed too while that step is picked. */
const CHANCES = [100, 90, 75, 66, 50, 33, 25, 10, 0]

/** Probability, ratchet and accent of the picked step, any track's (a right-click picks a drum step). */
function StepOptionsBar({ cell }: { cell: GrooveStep | null }) {
  const t = useT()
  const chance = cell?.probability ?? 100
  const ratchet = cell?.ratchet ?? 1
  const chances = CHANCES.includes(chance) ? CHANCES : [...CHANCES, chance].sort((a, b) => b - a)
  return (
    <>
    <div className="seq-field">
      <span>{t('grooveChance')}</span>
      <select aria-label={t('grooveChance')} disabled={!cell} value={chance} onChange={(e) => setGrooveStepOptions({ probability: Number(e.target.value) })}>
        {chances.map((value) => <option key={value} value={value}>{value} %</option>)}
      </select>
    </div>
    <div className="seq-field">
      <span>{t('grooveRatchet')}</span>
      <div className="segmented" role="group" aria-label={t('grooveRatchet')}>
        {Array.from({ length: MAX_RATCHET }, (_, i) => i + 1).map((value) => (
          <button key={value} type="button" disabled={!cell} aria-pressed={ratchet === value} onClick={() => setGrooveStepOptions({ ratchet: value })}>{value}</button>
        ))}
      </div>
      <button type="button" className={`small${cell?.accent ? ' on' : ''}`} disabled={!cell} aria-pressed={Boolean(cell?.accent)} onClick={() => setGrooveStepOptions({ accent: !cell?.accent })}>
        {t('grooveAccent')}
      </button>
      <Info text={t('grooveStepOptionsInfo')} label={t('grooveChance')} />
    </div>
    </>
  )
}

const SWINGS = [50, 54, 58, 62, 66, 70, 75]

/** The steps the picked track loops on, up to the part's length. */
function TrackLength({ index }: { index: number }) {
  const t = useT()
  const part = useStore((s) => partLength(s.groove))
  const length = useStore((s) => trackLength(s.groove, index))
  return (
    <div className="seq-field">
      <span>{t('grooveSteps')}</span>
      <select
        aria-label={t('grooveTrackLength')} value={length}
        // The part's own length means no length of its own, so the track follows every part's.
        onChange={(e) => setGrooveTrackLength(index, Number(e.target.value) >= part ? GROOVE_STEPS : Number(e.target.value))}
      >
        {Array.from({ length: part }, (_, i) => i + 1).map((value) => <option key={value} value={value}>{value}</option>)}
      </select>
      <Info text={t('grooveTrackLengthInfo')} label={t('grooveTrackLength')} />
    </div>
  )
}

/** The picked track's own swing. */
function TrackSwing({ index }: { index: number }) {
  const t = useT()
  const swing = useStore((s) => s.groove.tracks[index]?.swing ?? 50)
  const options = SWINGS.includes(swing) ? SWINGS : [...SWINGS, swing].sort((a, b) => a - b)
  return (
    <div className="seq-field">
      <span>{t('swing')}</span>
      <select aria-label={t('grooveTrackSwing')} value={swing} onChange={(e) => setGrooveTrackSwing(index, Number(e.target.value))}>
        {options.map((value) => <option key={value} value={value}>{value} %</option>)}
      </select>
      <Info text={t('grooveTrackSwingInfo')} label={t('grooveTrackSwing')} />
    </div>
  )
}

/** How many steps the part being edited has. */
function PartLength() {
  const t = useT()
  const length = useStore((s) => partLength(s.groove))
  return (
    <div className="seq-field">
      <span>{t('grooveSteps')}</span>
      <div className="segmented" role="group" aria-label={t('grooveSteps')}>
        {GROOVE_LENGTHS.map((option) => (
          <button key={option} type="button" aria-pressed={length === option} onClick={() => setGrooveLength(option)}>{option}</button>
        ))}
      </div>
    </div>
  )
}

/**
 * What acts on the selected track, named by its colour and name so it is clear which row the tools change: its own
 * length and swing, its automation, and generate, mutate and clear. The kit and adding a track close the row.
 */
function TrackBar({ name }: { name: string }) {
  const t = useT()
  const selected = useStore((s) => s.grooveTrack)
  const kit = useStore((s) => s.groove.kit)
  const color = useStore((s) => cssColor(grooveTrackColor(s.groove, s.grooveTrack)))
  const empty = useStore((s) => stepsOf(s.groove, s.grooveTrack).every((step) => step === null))
  const full = useStore((s) => s.groove.tracks.length >= MAX_GROOVE_TRACKS)
  return (
    <div className="seq-bar seq-track-bar" style={{ '--track': color } as React.CSSProperties}>
      <span className="track-name" title={t('grooveSelectTrack')}>{name}</span>
      <TrackLength index={selected} />
      <TrackSwing index={selected} />
      <div className="seq-field">
        <button type="button" title={t('grooveGenerateInfo')} onClick={generateGrooveTrack}>{t('grooveGenerate')}</button>
        <button type="button" disabled={empty} title={t('grooveMutateInfo')} onClick={mutateGrooveTrack}>{t('grooveMutate')}</button>
        <button type="button" disabled={empty} onClick={() => clearGrooveTrack(selected)}>{t('grooveClearTrack')}</button>
      </div>
      <TrackAutomation index={selected} />
      <span className="grow" />
      <div className="seq-field">
        <span>{t('grooveKit')}</span>
        <SoundSelect kits label={t('grooveKit')} sound={kit} channelId="groove:drums" onChange={setGrooveKit} />
        <PluginWarning sound={kit} />
        <PluginEditorButton channelId="groove:drums" sound={kit} />
      </div>
      <AddMenu
        id="add-groove-track" label={t('grooveAddTrack')} disabled={full} title={t('grooveTrackLimit').replace('{n}', String(MAX_GROOVE_TRACKS))}
        choices={[{ label: t('grooveAddSynth'), onPick: () => addGrooveTrackOf('synth') }, { label: t('grooveAddDrum'), onPick: () => addGrooveTrackOf('drums') }]}
      />
    </div>
  )
}

/**
 * Under the grid: the picked step's options when a step is picked, else a one-line hint. One line either way, so
 * picking a step does not move the grid.
 */
function StepBar({ empty }: { empty: boolean }) {
  const t = useT()
  const picked = useStore((s) => s.grooveStep)
  const synth = useStore((s) => s.groove.tracks[s.grooveTrack]?.kind === 'synth')
  const steps = useStore((s) => stepsOf(s.groove, s.grooveTrack))
  if (picked === null) {
    if (empty) {
      return (
        <div className="seq-bar seq-step-bar seq-empty-cta">
          <p className="hint">{t('grooveEmpty')}</p>
          <button type="button" className="accent" onClick={generateGroovePart}>{t('grooveQuickStart')}</button>
        </div>
      )
    }
    return <p className="hint seq-step-bar">{t('grooveStepPickHint')}</p>
  }
  return (
    <div className="seq-bar seq-step-bar" role="group" aria-label={t('grooveStepOptions')}>
      <span className="step-name">{synth ? t('grooveStepPicked').replace('{step}', String(picked + 1)) : `${t('grooveStepOptions')} · ${picked + 1}`}</span>
      <StepOptionsBar cell={steps[picked] ?? null} />
      <SplitButton picked={picked} steps={steps} />
      <button type="button" disabled={!steps[picked]} onClick={clearGrooveStep} title="Delete">{t('grooveClearStep')}</button>
      <span className="grow" />
      <button type="button" className="small" aria-label={t('dismiss')} title={`${t('dismiss')} (Esc)`} onClick={() => set({ grooveStep: null })}>✕</button>
    </div>
  )
}

/** Bar and beat numbers over the steps shown, lit with the playhead. */
function Ruler({ from, length }: { from: number; length: number }) {
  const steps = Array.from({ length }, (_, i) => from + i)
  return (
    <div className="seq-row seq-ruler" aria-hidden="true">
      <span />
      <div className="seq-steps">
        {beatsOf(steps).map((beat, b) => (
          <div key={b} className="seq-beat">
            {beat.map((step) => (
              <span key={step} data-step={step} className={step % 16 === 0 ? 'bar' : step % STEPS_PER_BEAT === 0 ? 'beat' : ''}>
                {step % STEPS_PER_BEAT === 0 ? `${Math.floor(step / 16) + 1}.${((step / STEPS_PER_BEAT) % 4) + 1}` : '·'}
              </span>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

/** The Groove view: a step sequencer with its own song of parts, played from the grid, the pads and the keys. */
/** A track's own volume knob, shown on its row since the knobs show only the selected track's. */
function TrackVolume({ index }: { index: number }) {
  const t = useT()
  const value = useStore((s) => {
    const track = s.groove.tracks[index]
    return track ? grooveKnobs(s.groove, track)[KNOBS.indexOf('keysVolume')] : 0
  })
  return <span className="track-volume mono" title={t('volume')}>{t('volumeShort')} {Math.round(value * 100)}%</span>
}

export function Groove() {
  const t = useT()
  const groove = useStore((s) => s.groove)
  const selected = useStore((s) => s.grooveTrack)
  const picked = useStore((s) => s.grooveStep)
  const page = useStore((s) => s.groovePage)
  const solo = useStore((s) => grooveSolo(s.groove, s.grooveSoloId))
  // A kit from the sound folder names its pads once main's scan arrives.
  useStore((s) => s.userSounds)
  // Joined, so the selector returns the same value while the names stay the same.
  const names = useStore((s) => s.groove.tracks.map((_, i) => grooveTrackName(s, i)).join('\n')).split('\n')
  const root = useRef<HTMLDivElement>(null)
  usePlayhead(root)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLElement && event.target.matches('input, select, textarea')) return
      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault()
        clearGrooveStep()
      } else if (event.key === 'Escape') {
        set({ grooveStep: null })
      } else if (event.key === 'PageDown' || event.key === 'PageUp') {
        event.preventDefault()
        setGroovePage(event.key === 'PageDown' ? 1 : -1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const length = partLength(groove)
  const shown = Math.min(length, WINDOW_STEPS)
  const from = Math.floor((page * PAGE_STEPS) / shown) * shown
  const drumNames = padNames(kitById(groove.kit))
  const empty = groove.tracks.every((_, index) => stepsOf(groove, index).every((step) => step === null))
  let synth = 0
  let drums = 0
  const drumTracks = groove.tracks.filter((track) => track.kind === 'drums').length
  const synthTracks = groove.tracks.length - drumTracks
  return (
    <div className="seq-view" ref={root}>
      <section className="seq-panel" aria-label="Groove">
        <SongLane />
        <PartsBar />
        <TrackBar name={names[selected] ?? ''} />
        <div className="seq-grid">
          <Ruler from={from} length={shown} />
          {groove.tracks.map((track, index) => {
            const isSelected = index === selected
            if (track.kind === 'synth') synth++
            else drums++
            const removable = (track.kind === 'drums' ? drumTracks : synthTracks) > 1
            const steps = stepsOf(groove, index)
            const own = trackLength(groove, index)
            const held = track.kind === 'synth' ? heldSteps(steps, own) : new Set<number>()
            const links = track.kind === 'synth' ? linksOf(steps, own) : () => ({ tie: false, joins: false, split: false })
            const cells = steps.slice(from, from + shown).map((cell, i) => ({ cell, step: from + i }))
            const notesOf = (step: number) => steps[step]?.notes.map(noteLabel).join(' ') ?? ''
            const isSolo = solo === track.id
            return (
              <div
                key={track.id}
                data-row={index}
                className={`seq-row ${track.kind}${isSelected ? ' selected' : ''}${grooveTrackSilent(track, solo) ? ' muted' : ''}`}
                style={{ '--track': cssColor(grooveTrackColor(groove, index)) } as React.CSSProperties}
              >
                <div className="seq-head">
                  <button
                    type="button" className="seq-chip" aria-pressed={isSelected} aria-label={names[index]} title={`${names[index]}: ${t('grooveSelectTrack')}`}
                    onClick={() => selectGrooveTrack(index)}
                  >
                    {index + 1}
                  </button>
                  <div className="seq-who">
                    <small>
                      {track.kind === 'drums' ? `${t('drums')} ${drums}` : `${t('grooveSynth')} ${synth}`}
                      <TrackVolume index={index} />
                      <TrackFx
                        name={names[index]}
                        track={track}
                        wheel={track.kind === 'synth' ? { target: { groove: index }, onChange: (mode) => setGrooveWheel(index, mode) } : undefined}
                        onMidiOut={(out) => setGrooveMidiOut(index, out)}
                      />
                      {removable && (
                        <button type="button" className="remove-layer" title={t('grooveRemoveTrack')} aria-label={`${t('grooveRemoveTrack')} ${names[index]}`} onClick={() => removeGrooveTrackAt(index)}>−</button>
                      )}
                    </small>
                    {track.kind === 'drums' ? (
                      <>
                        <select aria-label={t('grooveDrumPad')} value={track.pad} onChange={(e) => setGrooveDrumPad(index, Number(e.target.value))}>
                          {drumNames.map((name, pad) => <option key={pad} value={pad}>{name}</option>)}
                        </select>
                      </>
                    ) : (
                      <>
                        <SoundSelect sound={track.sound} channelId={`groove:${track.id}`} onChange={(sound) => selectGrooveSound(index, sound)} />
                        <PluginWarning sound={track.sound} />
                        <PluginEditorButton channelId={`groove:${track.id}`} sound={track.sound} />
                      </>
                    )}
                  </div>
                  <button
                    type="button" className={`small solo${isSolo ? ' on' : ''}`} aria-pressed={isSolo} title={t('solo')} aria-label={t('solo')}
                    onClick={() => toggleGrooveSolo(index)}
                  >S</button>
                  <button
                    type="button" className={`small${track.muted ? ' on' : ''}`} aria-pressed={track.muted} title={t('mute')} aria-label={t('mute')}
                    onClick={() => toggleGrooveMute(index)}
                  >M</button>
                </div>
                <div className="seq-steps">
                  {beatsOf(cells).map((beat, b) => (
                    <div key={b} className="seq-beat">
                      {beat.map(({ cell, step }) => {
                        const link = links(step)
                        return (
                        <button
                          key={step}
                          type="button"
                          data-step={step}
                          className={[
                            'cell',
                            cell ? 'on' : held.has(step) ? 'tail' : '',
                            link.tie ? 'tie' : '',
                            link.joins ? 'joins' : '',
                            link.split ? 'split' : '',
                            isSelected && picked === step ? 'picked' : '',
                            isSelected && Math.floor(step / PAGE_STEPS) === page ? 'paged' : '',
                          ].filter(Boolean).join(' ')}
                          aria-pressed={Boolean(cell)}
                          aria-label={`${names[index]} ${step + 1}${cell && track.kind === 'synth' ? `: ${notesOf(step)}` : ''}`}
                          title={cell && track.kind === 'synth' ? notesOf(step) : undefined}
                          // Steps past the track's own length are silent; a step that may not play is drawn fainter, the less likely the fainter.
                          disabled={step >= own}
                          style={step >= own ? { opacity: 0.2 } : cell?.probability !== undefined ? { opacity: 0.35 + (0.65 * cell.probability) / 100 } : undefined}
                          onClick={() => grooveCell(index, step)}
                          onContextMenu={(e) => {
                            e.preventDefault()
                            pickGrooveStep(index, step)
                          }}
                        >
                          {track.kind === 'synth' && cell && !link.tie && (
                            <span>{cell.notes.length > 1 ? `${noteLabel(cell.notes[0])}+${cell.notes.length - 1}` : noteLabel(cell.notes[0])}</span>
                          )}
                          {cell && (cell.accent || cell.ratchet) && <span>{`${cell.accent ? '>' : ''}${cell.ratchet ? `×${cell.ratchet}` : ''}`}</span>}
                        </button>
                        )
                      })}
                    </div>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
        <StepBar empty={empty} />
      </section>
      <Controller knobStrip />
    </div>
  )
}
