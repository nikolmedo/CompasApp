import { useEffect, useRef } from 'react'
import { CATEGORIES, INSTRUMENTS, kitById, KITS, padNames, soundName } from '../audio/sounds'
import { cssColor } from '../core/display'
import { isPluginSound, pickerTabs, pluginSound } from '../core/plugins'
import { GROOVE_LENGTHS, PAGE_STEPS, type GrooveTrack } from '../core/groove'
import { noteLabel } from '../core/theory'
import { useT } from '../i18n/strings'
import { grooveTrackColor } from '../state/padLook'
import {
  clearGrooveStep, clearGrooveTrack, grooveCell, grooveTrackName, positionBeats, selectGrooveSound, selectGrooveTrack, setGrooveDrumPad, setGrooveKit,
  setGrooveLength, setGroovePage, toggleGrooveMute,
} from '../state/performer'
import { PluginEditorButton, PluginWarning } from './PluginWarning'
import { set, useStore } from '../state/store'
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

/** Lights the column of the step being played, outside React: it moves sixteen times a bar. */
function usePlayhead(grid: React.RefObject<HTMLDivElement | null>, length: number) {
  const playing = useStore((s) => s.playing)
  useEffect(() => {
    const clear = () => grid.current?.querySelectorAll('.now').forEach((cell) => cell.classList.remove('now'))
    if (!playing) return clear
    let frame = 0
    let shown = -1
    const draw = () => {
      const beat = positionBeats()
      const step = beat < 0 ? -1 : Math.floor(beat * STEPS_PER_BEAT) % length
      if (step !== shown) {
        clear()
        if (step >= 0) grid.current?.querySelectorAll(`[data-step="${step}"]`).forEach((cell) => cell.classList.add('now'))
        shown = step
      }
      frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(frame)
      clear()
    }
  }, [playing, length, grid])
}

/** Splits steps into beats of four, the way a drum machine groups its buttons. */
const beatsOf = <T,>(items: T[]) =>
  Array.from({ length: Math.ceil(items.length / STEPS_PER_BEAT) }, (_, beat) => items.slice(beat * STEPS_PER_BEAT, (beat + 1) * STEPS_PER_BEAT))

/** Steps a longer synth note still holds: drawn as its tail. */
function heldSteps(track: GrooveTrack, length: number): Set<number> {
  const held = new Set<number>()
  track.steps.slice(0, length).forEach((cell, step) => {
    for (let i = 1; cell && i < cell.gate; i++) held.add((step + i) % length)
  })
  return held
}

function GrooveBar() {
  const t = useT()
  const groove = useStore((s) => s.groove)
  const selected = useStore((s) => s.grooveTrack)
  const picked = useStore((s) => s.grooveStep)
  const page = useStore((s) => s.groovePage)
  const pages = groove.length / PAGE_STEPS
  const track = groove.tracks[selected]
  return (
    <div className="seq-bar">
      <div className="seq-field">
        <span>{t('grooveSteps')}</span>
        <div className="segmented" role="group" aria-label={t('grooveSteps')}>
          {GROOVE_LENGTHS.map((length) => (
            <button key={length} type="button" aria-pressed={groove.length === length} onClick={() => setGrooveLength(length)}>{length}</button>
          ))}
        </div>
      </div>
      <div className="seq-field">
        <span>{t('grooveKit')}</span>
        <SoundSelect kits label={t('grooveKit')} sound={groove.kit} channelId="groove:drums" onChange={setGrooveKit} />
        <PluginWarning sound={groove.kit} />
        <PluginEditorButton channelId="groove:drums" sound={groove.kit} />
      </div>
      {pages > 1 && (
        <div className="seq-field seq-page">
          <span>{t('groovePads')}</span>
          <button type="button" aria-label={t('groovePagePrev')} onClick={() => setGroovePage(-1)}>‹</button>
          <span className="mono">{t('groovePage').replace('{page}', String(page + 1)).replace('{pages}', String(pages))}</span>
          <button type="button" aria-label={t('groovePageNext')} onClick={() => setGroovePage(1)}>›</button>
        </div>
      )}
      <span className="grow" />
      <button type="button" disabled={picked === null || !track?.steps[picked]} onClick={clearGrooveStep} title="Delete">{t('grooveClearStep')}</button>
      <button type="button" disabled={!track || track.steps.every((step) => step === null)} onClick={() => clearGrooveTrack(selected)}>{t('grooveClearTrack')}</button>
    </div>
  )
}

/** Bar and beat numbers over the steps, lit with the playhead. */
function Ruler({ length }: { length: number }) {
  const steps = Array.from({ length }, (_, step) => step)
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

/** The Groove view: a step sequencer with its own pattern, played from the grid, the pads and the keys. */
export function Groove() {
  const t = useT()
  const groove = useStore((s) => s.groove)
  const selected = useStore((s) => s.grooveTrack)
  const picked = useStore((s) => s.grooveStep)
  const page = useStore((s) => s.groovePage)
  // Joined, so the selector returns the same value while the names stay the same.
  const names = useStore((s) => s.groove.tracks.map((_, i) => grooveTrackName(s, i)).join('\n')).split('\n')
  const grid = useRef<HTMLDivElement>(null)
  usePlayhead(grid, groove.length)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLElement && event.target.matches('input, select, textarea')) return
      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault()
        clearGrooveStep()
      } else if (event.key === 'Escape') {
        set({ grooveStep: null })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const drumNames = padNames(kitById(groove.kit))
  const empty = groove.tracks.every((track) => track.steps.every((step) => step === null))
  const hint = picked !== null ? t('grooveStepPicked').replace('{step}', String(picked + 1)) : t(empty ? 'grooveEmpty' : 'grooveHint')
  let synth = 0
  return (
    <div className="seq-view">
      <section className="seq-panel" aria-label="Groove">
        <GrooveBar />
        <div ref={grid} className="seq-grid">
          <Ruler length={groove.length} />
          {groove.tracks.map((track, index) => {
            const isSelected = index === selected
            if (track.kind === 'synth') synth++
            const held = track.kind === 'synth' ? heldSteps(track, groove.length) : new Set<number>()
            const cells = track.steps.slice(0, groove.length).map((cell, step) => ({ cell, step }))
            const notesOf = (step: number) => track.steps[step]?.notes.map(noteLabel).join(' ') ?? ''
            return (
              <div
                key={track.id}
                className={`seq-row ${track.kind}${isSelected ? ' selected' : ''}${track.muted ? ' muted' : ''}`}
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
                    <small>{track.kind === 'drums' ? t('drums') : `${t('grooveSynth')} ${synth}`}</small>
                    {track.kind === 'drums' ? (
                      <select aria-label={t('grooveDrumPad')} value={track.pad} onChange={(e) => setGrooveDrumPad(index, Number(e.target.value))}>
                        {drumNames.map((name, pad) => <option key={pad} value={pad}>{name}</option>)}
                      </select>
                    ) : (
                      <>
                        <SoundSelect sound={track.sound} channelId={`groove:${track.id}`} onChange={(sound) => selectGrooveSound(index, sound)} />
                        <PluginWarning sound={track.sound} />
                        <PluginEditorButton channelId={`groove:${track.id}`} sound={track.sound} />
                      </>
                    )}
                  </div>
                  <button
                    type="button" className={`small${track.muted ? ' on' : ''}`} aria-pressed={track.muted} title={t('mute')} aria-label={t('mute')}
                    onClick={() => toggleGrooveMute(index)}
                  >M</button>
                </div>
                <div className="seq-steps">
                  {beatsOf(cells).map((beat, b) => (
                    <div key={b} className="seq-beat">
                      {beat.map(({ cell, step }) => (
                        <button
                          key={step}
                          type="button"
                          data-step={step}
                          className={[
                            'cell',
                            cell ? 'on' : held.has(step) ? 'tail' : '',
                            isSelected && picked === step ? 'picked' : '',
                            isSelected && Math.floor(step / PAGE_STEPS) === page ? 'paged' : '',
                          ].filter(Boolean).join(' ')}
                          aria-pressed={Boolean(cell)}
                          aria-label={`${names[index]} ${step + 1}${cell && track.kind === 'synth' ? `: ${notesOf(step)}` : ''}`}
                          title={cell && track.kind === 'synth' ? notesOf(step) : undefined}
                          onClick={() => grooveCell(index, step)}
                        >
                          {track.kind === 'synth' && cell && (
                            <span>{cell.notes.length > 1 ? `${noteLabel(cell.notes[0])}+${cell.notes.length - 1}` : noteLabel(cell.notes[0])}</span>
                          )}
                        </button>
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
        <p className="hint">{hint}</p>
      </section>
      <Controller />
    </div>
  )
}
