import { memo, useEffect, useRef, useState } from 'react'
import { CATEGORIES, INSTRUMENTS, KITS, kitById, padNames, soundName } from '../audio/sounds'
import { userSound } from '../core/userSounds'
import { isPluginSound, openingTab, pickerTabs, pluginSound, type SoundTab } from '../core/plugins'
import { GRIDS, MAX_LOOP_TRACKS, notesInRange, snapDelta, type GridId, type LoopNote, type Track } from '../core/loop'
import { PAGE_STEPS, partLength, songSteps } from '../core/groove'
import { PRESETS } from '../core/presets'
import { noteLabel } from '../core/theory'
import { useT } from '../i18n/strings'
import { LESSONS } from '../lessons/lessons'
import { startLesson } from '../lessons/runner'
import {
  addLoopLayer, analyser, setLayerMidiOut, setLayerWheel, armPads, clearAll, clearTrack, removeLoopLayer, deleteNotes, duplicateSelection, loadPreset, moveNotes, positionBeats, previewNote, quantizeAll, redo, refreshMix, selectSound, setBars, setBpm, stretchSelection, tapTempo, togglePlay, toggleRecord, toggleSolo, undo,
} from '../state/performer'
import { AddMenu } from './AddMenu'
import { TrackFx } from './TrackFx'
import { FileMenu } from './FileMenu'
import { Info } from './Info'
import { MetronomeIcon, MoreIcon, RedoIcon, UndoIcon } from './icons'
import { PluginEditorButton, PluginWarning } from './PluginWarning'
import { drumTrack, KNOBS, layerKnobs, PADS_VOLUME_KNOB, set, updateTrack, useStore } from '../state/store'

/** Subtle output level meter driven directly from the audio analyser without React re-renders. */
function LevelMeter() {
  const fill = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let frame = 0
    let data: Uint8Array<ArrayBuffer> | null = null
    const draw = () => {
      const node = analyser()
      if (node && fill.current) {
        if (!data || data.length !== node.fftSize) data = new Uint8Array(new ArrayBuffer(node.fftSize))
        node.getByteTimeDomainData(data)
        let peak = 0
        for (let i = 0; i < data.length; i++) {
          const v = Math.abs(data[i] - 128) / 128
          if (v > peak) peak = v
        }
        const level = Math.min(1, peak * 1.8)
        fill.current.style.transform = `scaleX(${level.toFixed(3)})`
        fill.current.classList.toggle('hot', level > 0.85)
      }
      frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [])
  return (
    <div className="vu" aria-hidden="true">
      <div ref={fill} className="vu-fill" />
    </div>
  )
}

/**
 * Play, record, undo, tempo and the file menu: the same bar in every view. What belongs to one view's content (the
 * loop's length and grid, Groove's steps) sits in that view's own toolbar.
 */
export function Transport() {
  const t = useT()
  const playing = useStore((s) => s.playing)
  const recording = useStore((s) => s.recording)
  const countingIn = useStore((s) => s.countingIn)
  const bpm = useStore((s) => s.bpm)
  const metronome = useStore((s) => s.metronome)
  const files = useStore((s) => s.view === 'play' || s.view === 'groove')
  // Groove's length is the part's or the whole song's.
  const span = useStore((s) => (s.view === 'groove' ? (s.grooveMode === 'song' ? songSteps(s.groove) : partLength(s.groove)) / PAGE_STEPS : s.bars))
  const canUndo = useStore((s) => s.canUndo)
  const canRedo = useStore((s) => s.canRedo)
  const connected = useStore((s) => s.inputs.length > 0)
  const readout = useRef<HTMLSpanElement>(null)
  const [bpmDraft, setBpmDraft] = useState(String(bpm))

  useEffect(() => setBpmDraft(String(bpm)), [bpm])

  useEffect(() => {
    if (!playing) {
      if (readout.current) readout.current.textContent = '1.1'
      return
    }
    let frame = 0
    const draw = () => {
      const beat = positionBeats()
      const wrapped = ((beat % (span * 4)) + span * 4) % (span * 4)
      if (readout.current) {
        readout.current.textContent = beat < 0 ? `-${Math.ceil(-beat)}` : `${Math.floor(wrapped / 4) + 1}.${Math.floor(wrapped % 4) + 1}`
      }
      frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [playing, span])

  const commitBpm = () => {
    const parsed = Number(bpmDraft)
    if (Number.isFinite(parsed) && bpmDraft.trim() !== '') setBpm(parsed)
    else setBpmDraft(String(bpm))
  }

  return (
    <div className="transport">
      <button type="button" className={`record${recording ? ' on' : ''}`} onClick={toggleRecord} aria-pressed={recording} title={`${t('record')} (R)`}>
        <i />
        {recording ? (countingIn ? t('countIn') : t('stopRecording')) : t('record')}
        {!connected && !recording && <kbd className="inline-kbd">R</kbd>}
      </button>
      <button type="button" className="play" onClick={togglePlay} title={`${t(playing ? 'stop' : 'playLoop')} (${t('spaceKey')})`}>
        <i className={playing ? 'square' : 'triangle'} />
        {playing ? t('stop') : t('playLoop')}
        {!connected && <kbd className="inline-kbd">{t('spaceKey')}</kbd>}
      </button>
      <span className="position" ref={readout}>1.1</span>

      <div className="group">
        <button type="button" className="icon-button" onClick={undo} disabled={!canUndo} title={`${t('undo')} (Ctrl+Z)`} aria-label={t('undo')}><UndoIcon /></button>
        <button type="button" className="icon-button" onClick={redo} disabled={!canRedo} title={`${t('redo')} (Ctrl+Shift+Z)`} aria-label={t('redo')}><RedoIcon /></button>
      </div>

      <div className="group tempo">
        <input
          type="number" min={30} max={240} value={bpmDraft} aria-label="BPM"
          onChange={(e) => {
            const raw = e.target.value
            setBpmDraft(raw)
            const n = Number(raw)
            // Apply stepper clicks immediately once inside the valid range, without fighting partial typing like "1" -> "120".
            if (raw.length >= 2 && Number.isFinite(n) && n >= 30 && n <= 240) setBpm(n)
          }}
          onBlur={commitBpm}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              commitBpm()
              e.currentTarget.blur()
            } else if (e.key === 'Escape') {
              setBpmDraft(String(bpm))
              e.currentTarget.blur()
            }
          }}
        />
        <span>BPM</span>
        <button type="button" onClick={tapTempo}>{t('tap')}</button>
        <button
          type="button" className={`icon-button${metronome ? ' on' : ''}`} aria-pressed={metronome} title={t('metronome')} aria-label={t('metronome')}
          onClick={() => set({ metronome: !metronome })}
        >
          <MetronomeIcon />
        </button>
      </div>

      <LevelMeter />
      {files && <FileMenu />}
    </div>
  )
}

/** The loop's length, its grid and Easy mode: settings of the loop, so they sit over it, not in the transport. */
function LoopSettings() {
  const t = useT()
  const bars = useStore((s) => s.bars)
  const openTake = useStore((s) => s.openTake)
  const quantize = useStore((s) => s.quantize)
  const timingAssist = useStore((s) => s.timingAssist)
  return (
    <div className="loop-settings">
      <label title={openTake ? t('firstTakeHint') : undefined}>
        <select value={bars} disabled={openTake} onChange={(e) => setBars(Number(e.target.value))} aria-label={t('bars')}>
          {[...new Set([1, 2, 4, 8, bars])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
        {t('bars')}
      </label>
      <label title={t('quantizeHint')}>
        {t('quantize')}
        <select value={quantize} onChange={(e) => set({ quantize: e.target.value as GridId })}>
          {Object.keys(GRIDS).map((id) => <option key={id}>{id}</option>)}
        </select>
      </label>
      <button type="button" className={timingAssist ? 'on' : ''} aria-pressed={timingAssist} title={t('timingAssistHint')} onClick={() => set({ timingAssist: !timingAssist })}>
        {t('timingAssist')}
      </button>
    </div>
  )
}

/** Edits of everything recorded at once, rare enough to wait in a menu. */
function LoopActions({ hasNotes }: { hasNotes: boolean }) {
  const t = useT()
  const menu = useRef<HTMLDivElement>(null)
  const run = (action: () => void) => () => {
    menu.current?.hidePopover()
    action()
  }
  return (
    <>
      <button type="button" className="icon-button" popoverTarget="loop-actions" title={t('moreActions')} aria-label={t('moreActions')}
        style={{ anchorName: '--loop-actions' } as React.CSSProperties}>
        <MoreIcon />
      </button>
      <div ref={menu} id="loop-actions" popover="auto" className="file-menu-list" style={{ positionAnchor: '--loop-actions' } as React.CSSProperties}>
        <button type="button" disabled={!hasNotes} title={t('quantizeHint')} onClick={run(quantizeAll)}>{t('quantizeNow')}</button>
        <button type="button" disabled={!hasNotes} onClick={run(clearAll)}>{t('clearAll')}</button>
      </div>
    </>
  )
}

function SoundPicker({ track }: { track: Track }) {
  const t = useT()
  const library = useStore((s) => s.library)
  const plugins = useStore((s) => s.plugins)
  const userSounds = useStore((s) => s.userSounds)
  const id = `picker-${track.id}`
  const drums = track.kind === 'drums'
  const tabs = pickerTabs(library, plugins.length)
  const [tab, setTab] = useState<SoundTab>(() => openingTab(tabs, track.sound))
  const shown = tabs.includes(tab) ? tab : tabs[0]
  // A plugin that names its selected program (preset) shows it beside its own name.
  const program = useStore((s) => (isPluginSound(track.sound) ? s.pluginParams[track.id]?.program ?? null : null))
  const named = drums && !isPluginSound(track.sound) ? kitById(track.sound).name : soundName(track.sound, plugins, t('pluginUnknown'))
  const current = program ? `${named} · ${program}` : named
  // Choosing is silent: the next note played is the preview.
  const choose = (sound: string) => selectSound(track.id, sound)
  // The player's own sounds from the sound folder head the app's own library, kits for drums, instruments otherwise.
  const mine = userSounds.filter((sound) => (sound.kind === 'kit') === drums).map((sound) => ({ id: userSound(sound.id), name: sound.name }))
  const groups =
    shown === 'external'
      ? plugins.length ? [{ title: t('libraryExternal'), items: plugins.map((plugin) => ({ id: pluginSound(plugin.id), name: plugin.name })) }] : []
      : [
          ...(mine.length ? [{ title: t('mySounds'), items: mine }] : []),
          ...(drums
            ? [{ title: t('kits'), items: KITS.map((kit) => ({ id: kit.id, name: kit.name })) }]
            : CATEGORIES.map((category) => ({
                title: t(category),
                items: INSTRUMENTS.filter((instrument) => instrument.category === category),
              }))),
        ]
  return (
    <>
      <span className="sound-row">
        <button type="button" className="sound" popoverTarget={id} title={`${current} · ${t('chooseSound')}`}>
          {current}
        </button>
        <PluginWarning sound={track.sound} />
        <PluginEditorButton channelId={track.id} sound={track.sound} />
      </span>
      <div
        id={id}
        popover="auto"
        className={`picker${drums ? ' kits' : ''}`}
        onToggle={(event) => {
          if (event.newState !== 'open') return
          setTab(openingTab(tabs, track.sound))
          const panel = event.currentTarget
          requestAnimationFrame(() => panel.querySelector('.current')?.scrollIntoView({ block: 'nearest' }))
        }}
      >
        {tabs.length > 1 && (
          <div className="picker-tabs" role="tablist">
            {tabs.map((name) => (
              <button key={name} type="button" role="tab" aria-selected={name === shown} className={name === shown ? 'on' : ''} onClick={() => setTab(name)}>
                {t(name === 'own' ? 'libraryOwn' : 'libraryExternal')}
              </button>
            ))}
          </div>
        )}
        {shown === 'external' && !plugins.length && <p className="hint picker-empty">{t('externalEmpty')}</p>}
        {groups.map((group) => (
          <div key={group.title}>
            <h4>{group.title}</h4>
            {group.items.map((item) => (
              <button key={item.id} type="button" className={item.id === track.sound ? 'current' : ''} onClick={() => choose(item.id)}>
                {item.name}
              </button>
            ))}
          </div>
        ))}
      </div>
    </>
  )
}

/** Starter loops by genre, one click away from the loop they fill. */
function PresetPicker({ highlight = false }: { highlight?: boolean }) {
  const t = useT()
  const lang = useStore((s) => s.lang)
  const presetId = useStore((s) => s.presetId)
  const panel = useRef<HTMLDivElement>(null)
  return (
    <>
      <button type="button" className={highlight ? 'accent' : ''} popoverTarget="preset-picker" style={{ anchorName: '--presets' } as React.CSSProperties}>
        {t('starterLoops')}
      </button>
      <div ref={panel} id="preset-picker" popover="auto" className="presets" style={{ positionAnchor: '--presets' } as React.CSSProperties}>
        <p className="hint">{t('starterLoopsHint')}</p>
        <div className="preset-grid">
          {PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className={preset.id === presetId ? 'current' : ''}
              onClick={() => { loadPreset(preset.id); panel.current?.hidePopover() }}
            >
              <strong>{preset.name}</strong>
              <span className="mono">{preset.bpm} BPM</span>
              <small>{preset.hint[lang]}</small>
            </button>
          ))}
        </div>
      </div>
    </>
  )
}

interface Selection {
  trackId: string
  indices: ReadonlySet<number>
}

interface LaneProps {
  track: Track
  beats: number
  editing: boolean
  selection: Selection | null
  onSelect: (selection: Selection | null) => void
}

/** Vertical placement and length of a note inside its lane. */
function noteStyle(track: Track, note: LoopNote, start: number, beats: number, low: number, span: number): React.CSSProperties {
  return {
    left: `${(start / beats) * 100}%`,
    width: track.kind === 'drums' ? undefined : `${Math.max(0.6, (note.duration / beats) * 100)}%`,
    bottom: `${8 + ((note.note - low) / span) * 78}%`,
    opacity: 0.45 + note.velocity * 0.55,
  }
}

function LaneView({ track, beats, editing, selection, onSelect }: LaneProps) {
  const t = useT()
  const grid = useStore((s) => GRIDS[s.quantize])
  const lane = useRef<HTMLDivElement>(null)
  // While dragging, the notes are drawn at their new place; the loop itself changes on release.
  const [drag, setDrag] = useState<{ anchor: number; delta: number } | null>(null)
  const [marquee, setMarquee] = useState<{ from: number; to: number } | null>(null)
  const selected = selection?.trackId === track.id ? selection.indices : EMPTY

  if (track.notes.length === 0) return <div className="lane empty">{t(track.kind === 'drums' ? 'emptyDrums' : 'empty')}</div>

  const pitches = track.notes.map((note) => note.note)
  const low = track.kind === 'drums' ? 0 : Math.min(...pitches)
  const span = track.kind === 'drums' ? 15 : Math.max(11, Math.max(...pitches) - low)
  const beatAt = (clientX: number) => {
    const box = lane.current!.getBoundingClientRect()
    return Math.min(beats, Math.max(0, ((clientX - box.left) / box.width) * beats))
  }
  const wrap = (beat: number) => ((beat % beats) + beats) % beats

  if (!editing) {
    return (
      <div className="lane" style={{ '--beats': beats } as React.CSSProperties}>
        {track.notes.map((note, i) => <i key={i} style={noteStyle(track, note, note.start, beats, low, span)} />)}
      </div>
    )
  }

  const grabNote = (index: number) => (event: React.PointerEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    const note = track.notes[index]
    let indices = selected
    if (event.shiftKey) {
      const next = new Set(selected)
      if (next.has(index)) next.delete(index)
      else next.add(index)
      indices = next
    } else if (!selected.has(index)) {
      indices = new Set([index])
    }
    onSelect({ trackId: track.id, indices })
    previewNote(track, note)
    if (!indices.has(index)) return
    const origin = beatAt(event.clientX)
    const target = event.currentTarget
    const move = (e: PointerEvent) => setDrag({ anchor: index, delta: snapDelta(note.start, beatAt(e.clientX) - origin, grid, beats) })
    const cleanup = () => {
      target.removeEventListener('pointermove', move)
      target.removeEventListener('pointerup', up)
      target.removeEventListener('pointercancel', cancel)
      setDrag(null)
    }
    const cancel = () => cleanup()
    const up = (e: PointerEvent) => {
      cleanup()
      const delta = snapDelta(note.start, beatAt(e.clientX) - origin, grid, beats)
      // A plain click must not nudge a note onto the grid.
      if (Math.abs(e.clientX - event.clientX) > 3) moveNotes(track.id, indices, delta)
    }
    target.addEventListener('pointermove', move)
    target.addEventListener('pointerup', up)
    target.addEventListener('pointercancel', cancel)
  }

  const startMarquee = (event: React.PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId)
    const from = beatAt(event.clientX)
    const target = event.currentTarget
    setMarquee({ from, to: from })
    const move = (e: PointerEvent) => setMarquee({ from, to: beatAt(e.clientX) })
    const cleanup = () => {
      target.removeEventListener('pointermove', move)
      target.removeEventListener('pointerup', up)
      target.removeEventListener('pointercancel', cancel)
      setMarquee(null)
    }
    const cancel = () => cleanup()
    const up = (e: PointerEvent) => {
      cleanup()
      const indices = Math.abs(e.clientX - event.clientX) > 3 ? notesInRange(track.notes, from, beatAt(e.clientX)) : []
      onSelect(indices.length ? { trackId: track.id, indices: new Set(indices) } : null)
    }
    target.addEventListener('pointermove', move)
    target.addEventListener('pointerup', up)
    target.addEventListener('pointercancel', cancel)
  }

  return (
    <div ref={lane} className="lane edit" style={{ '--beats': beats } as React.CSSProperties} onPointerDown={startMarquee}>
      {track.notes.map((note, i) => {
        const moving = drag !== null && selected.has(i)
        const start = moving ? wrap(note.start + drag.delta) : note.start
        return (
          <button
            key={i}
            type="button"
            className={`note${selected.has(i) ? ' selected' : ''}`}
            style={noteStyle(track, note, start, beats, low, span)}
            aria-label={`${track.kind === 'drums' ? padNames(kitById(track.sound))[note.note] : noteLabel(note.note)} @ ${(start + 1).toFixed(2)}`}
            aria-pressed={selected.has(i)}
            onPointerDown={grabNote(i)}
          />
        )
      })}
      {marquee && (
        <div
          className="marquee"
          style={{ left: `${(Math.min(marquee.from, marquee.to) / beats) * 100}%`, width: `${(Math.abs(marquee.to - marquee.from) / beats) * 100}%` }}
        />
      )}
    </div>
  )
}

/**
 * setKnob replaces the track object (and the tracks array) on every knob event, but keeps each notes array.
 * The lane draws only these fields, so comparing them keeps a knob turn from redrawing every note.
 */
const Lane = memo(
  LaneView,
  (a, b) =>
    a.track.id === b.track.id && a.track.kind === b.track.kind && a.track.sound === b.track.sound && a.track.notes === b.track.notes &&
    a.beats === b.beats && a.editing === b.editing && a.selection === b.selection && a.onSelect === b.onSelect,
)

const EMPTY: ReadonlySet<number> = new Set()

/** A layer's volume knob (the pads' for the drums), shown on every layer since the knob itself shows only the armed one's. */
function LayerVolume({ track }: { track: Track }) {
  const t = useT()
  const value = useStore((s) => (track.kind === 'drums' ? s.knobs[PADS_VOLUME_KNOB] : layerKnobs(s, track)[KNOBS.indexOf('keysVolume')]))
  return <small className="layer-volume mono" title={t('volume')}>{t('volumeShort')} {Math.round(value * 100)}%</small>
}

/**
 * The loop: pad layers and keys layers, each with its own sound (it starts with one of pads and three of keys). The
 * armed pad layer is the one the pads play and record on; the armed keys layer is the one the keys do.
 */
export function Tracks() {
  const t = useT()
  const tracks = useStore((s) => s.tracks)
  const armed = useStore((s) => s.armed)
  const armedPads = useStore((s) => drumTrack(s).id)
  const soloTrackId = useStore((s) => s.soloTrackId)
  const bars = useStore((s) => s.bars)
  const playing = useStore((s) => s.playing)
  const recording = useStore((s) => s.recording)
  const editing = useStore((s) => s.editing)
  const pro = useStore((s) => s.mode === 'pro')
  const playhead = useRef<HTMLDivElement>(null)
  const [selection, setSelection] = useState<Selection | null>(null)
  const hasNotes = tracks.some((track) => track.notes.length > 0)
  const count = selection?.indices.size ?? 0

  const removeSelection = () => {
    if (selection) deleteNotes(selection.trackId, selection.indices)
    setSelection(null)
  }

  // A duplicate selects its copies, so they can be dragged into place right away.
  const keepSelection = useRef<Selection | null>(null)
  const duplicate = () => {
    if (!selection) return
    keepSelection.current = { trackId: selection.trackId, indices: duplicateSelection(selection.trackId, selection.indices) }
  }

  // Indices point into the recorded notes. Moving keeps them valid; adding or removing notes
  // (a new take, undo, delete) does not, so the selection is dropped then, except after a duplicate.
  const noteCounts = tracks.map((track) => track.notes.length).join(',')
  useEffect(() => {
    setSelection(keepSelection.current)
    keepSelection.current = null
  }, [noteCounts, editing])

  useEffect(() => {
    if (!editing) return
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLElement && event.target.matches('input, select, textarea')) return
      if ((event.key === 'Delete' || event.key === 'Backspace') && selection) {
        event.preventDefault()
        deleteNotes(selection.trackId, selection.indices)
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'd' && selection) {
        event.preventDefault()
        duplicate()
      } else if (event.key === 'Escape') {
        if (selection) setSelection(null)
        else set({ editing: false })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [editing, selection])

  useEffect(() => {
    if (!playing) return
    let frame = 0
    const draw = () => {
      const length = bars * 4
      const beat = Math.max(0, positionBeats())
      if (playhead.current) playhead.current.style.left = `${((beat % length) / length) * 100}%`
      frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [playing, bars])

  const [dismissedQuickStart, setDismissedQuickStart] = useState(false)
  const showLessons = useStore((s) => s.showLessons)
  const sidePanelOpen = useStore((s) => s.sidePanelOpen)
  let layer = 0
  let pads = 0
  const padLayers = tracks.filter((track) => track.kind === 'drums').length
  const keysLayers = tracks.length - padLayers
  const openPresets = () => {
    const el = document.getElementById('preset-picker') as (HTMLElement & { showPopover?: () => void }) | null
    el?.showPopover?.()
  }
  const openFirstLesson = () => {
    set({ view: 'learn' })
    if (LESSONS[0]) startLesson(LESSONS[0].id)
  }
  return (
    <section className={`tracks${recording ? ' recording' : ''}${editing ? ' editing' : ''}`} aria-label="Loop">
      <div className="tracks-bar">
        {!editing && <PresetPicker highlight={!hasNotes} />}
        {!editing && (
          <AddMenu
            id="add-layer" label={t('addLayer')} disabled={tracks.length >= MAX_LOOP_TRACKS}
            title={t('layerLimit').replace('{n}', String(MAX_LOOP_TRACKS))}
            choices={[{ label: t('addLayerKeys'), onPick: () => addLoopLayer('keys') }, { label: t('addLayerPads'), onPick: () => addLoopLayer('drums') }]}
          />
        )}
        {editing && <Info label={t('edit')} text={t('editHint')} />}
        {editing && <span className="mono">{count} {t('selectedCount')}</span>}
        {editing && <button type="button" disabled={count === 0} onClick={duplicate} title={t('duplicateHint')}>{t('duplicateSelection')}</button>}
        {editing && (
          <button type="button" disabled={count === 0} onClick={() => selection && stretchSelection(selection.trackId, selection.indices, 2)} title={t('stretchHint')}>
            {t('stretchSelection')}
          </button>
        )}
        {editing && (
          <button type="button" disabled={count === 0} onClick={() => selection && stretchSelection(selection.trackId, selection.indices, 0.5)} title={t('stretchHint')}>
            {t('shrinkSelection')}
          </button>
        )}
        {editing && <button type="button" disabled={count === 0} onClick={removeSelection} title="Delete">{t('deleteSelection')}</button>}
        <span className="grow" />
        <LoopSettings />
        <button type="button" className={editing ? 'on' : ''} aria-pressed={editing} disabled={!editing && !hasNotes} onClick={() => set({ editing: !editing })}>
          {editing ? t('editDone') : t('edit')}
        </button>
        <LoopActions hasNotes={hasNotes} />
      </div>
      {!hasNotes && !editing && !dismissedQuickStart && (
        <div className="quick-start" role="region" aria-label={t('quickStartTitle')}>
          <div className="quick-start-copy">
            <strong>{t('quickStartTitle')}</strong>
            <span>{t('quickStartBody')}</span>
          </div>
          <div className="quick-start-actions">
            <button type="button" className="accent" onClick={openPresets}>{t('starterLoops')}</button>
            {showLessons && <button type="button" onClick={openFirstLesson}>{t('quickStartLesson')}</button>}
            {!sidePanelOpen && (
              <button type="button" onClick={() => set({ sidePanelOpen: true, panel: 'coach' })}>{t('quickStartGuide')}</button>
            )}
            <button type="button" className="link quick-start-close" aria-label={t('dismiss')} onClick={() => setDismissedQuickStart(true)}>×</button>
          </div>
        </div>
      )}
      <div className="track-rows">
        {tracks.map((track) => {
          const isDrums = track.kind === 'drums'
          const isArmed = track.id === (isDrums ? armedPads : armed)
          const isSolo = soloTrackId === track.id
          const dimmed = soloTrackId ? !isSolo : track.muted
          if (isDrums) pads++
          else layer++
          const arm = () => (isDrums ? armPads(track.id) : set({ armed: track.id }))
          const armTitle = isDrums ? t(isArmed ? 'armedPads' : 'armPads') : t(isArmed ? 'armed' : 'arm')
          const removable = (isDrums ? padLayers : keysLayers) > 1
          const layerName = isDrums ? (padLayers > 1 ? `${t('drums')} ${pads}` : t('drums')) : `${t('layer')} ${layer}`
          return (
            <div key={track.id} className={`track ${track.kind}${isArmed ? ' armed' : ''}${dimmed ? ' muted' : ''}`}>
              <button
                type="button"
                className="arm"
                aria-pressed={isArmed}
                title={armTitle}
                onClick={arm}
              />
              <div className="who">
                <div className="who-head">
                  <button type="button" className="layer-label" onClick={arm} title={armTitle}>
                    {layerName}
                  </button>
                  <LayerVolume track={track} />
                  <TrackFx
                    name={layerName}
                    track={track}
                    wheel={isDrums ? undefined : { target: { layer: track.id }, onChange: (mode) => setLayerWheel(track.id, mode) }}
                    onMidiOut={(out) => setLayerMidiOut(track.id, out)}
                  />
                  {removable && (
                    <button type="button" className="remove-layer" title={t('removeLayer')} aria-label={t('removeLayer')} onClick={() => removeLoopLayer(track.id)}>−</button>
                  )}
                </div>
                <SoundPicker track={track} />
              </div>
              <Lane track={track} beats={bars * 4} editing={editing} selection={selection} onSelect={setSelection} />
              {pro && (
                <input
                  type="range" min={0} max={1} step={0.01} value={track.volume} aria-label={t('volume')}
                  onChange={(e) => { updateTrack(track.id, { volume: Number(e.target.value) }); refreshMix() }}
                />
              )}
              <button
                type="button" className={`small solo${isSolo ? ' on' : ''}`} aria-pressed={isSolo} title={t('solo')} aria-label={t('solo')}
                onClick={() => toggleSolo(track.id)}
              >S</button>
              <button
                type="button" className={`small${track.muted ? ' on' : ''}`} aria-pressed={track.muted} title={t('mute')} aria-label={t('mute')}
                onClick={() => { updateTrack(track.id, { muted: !track.muted }); refreshMix() }}
              >M</button>
              <button type="button" className="small clear-btn" title={t('clear')} aria-label={t('clear')} disabled={track.notes.length === 0} onClick={() => clearTrack(track.id)}>×</button>
            </div>
          )
        })}
        <div className="playhead-rail"><div ref={playhead} className={`playhead${playing ? ' on' : ''}`} /></div>
      </div>
    </section>
  )
}
