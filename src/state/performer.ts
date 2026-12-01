import { Engine, encodeWav } from '../audio/engine'
import { INSTRUMENTS, instrumentById, kitById, KITS, PAD_NAMES } from '../audio/sounds'
import { Arpeggiator, divisionBeats, stepStart } from '../core/arp'
import { suggest, type PlayedNote } from '../core/coach'
import {
  ASSIST_GRID, GRIDS, notesInWindow, placeNote, quantizeBeat, quantizeNotes, removeNotes, resizeNotes, shiftNotes, tidyNotes, toMidiFile, validateSong, type LoopNote, type Track,
} from '../core/loop'
import {
  clockBpm, describeEvent, DEVICE_PARAM, inferOctave, learnStep, octaveFromReport, parseAkaiSysex, parseMidi, portRole, readDeviceReport, resolve,
  type ActionId,
} from '../core/mapping'
import { buildPreset, PRESET_BARS, presetById } from '../core/presets'
import { chordFor, chordName, noteLabel, romanNumeral, snapToScale, type ScaleId } from '../core/theory'
import { DISPLAY } from '../core/display'
import { KNOB_LABELS } from '../i18n/strings'
import { answerScreenQuery, setDisplayOutput } from './deviceDisplay'
import { armedTrack, DEFAULT_KNOBS, defaultTracks, drumTrack, get, KNOBS, loopBeats, set, updateTrack, type PortInfo, type State } from './store'

export type InputSource = 'ui' | 'midi'

export type PerformEvent =
  | { type: 'key'; note: number; notes: number[]; velocity: number; held: number[] }
  | { type: 'keyUp'; held: number[] }
  | { type: 'pad'; index: number; velocity: number }
  | { type: 'signal'; name: string }

const listeners = new Set<(event: PerformEvent) => void>()
/** Lessons and other observers subscribe here to what the player does. */
export function onPerform(listener: (event: PerformEvent) => void) {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
const emit = (event: PerformEvent) => listeners.forEach((listener) => listener(event))
export const signal = (name: string) => emit({ type: 'signal', name })

// ---------- audio ----------

let ctx: AudioContext | undefined
let engine: Engine | undefined
const sampleBuffers = new Map<number, AudioBuffer>()

export function audio(): Engine {
  if (!engine) {
    ctx = new AudioContext({ latencyHint: 'interactive' })
    engine = new Engine(ctx)
    applyMix(engine, get())
    setInterval(tick, 25)
    setInterval(refreshTip, 1500)
  }
  if (ctx!.state === 'suspended') void ctx!.resume()
  return engine
}

export const audioTime = () => ctx?.currentTime ?? 0
/** Stops scheduled one-shot audio in a named group (e.g. lesson demos) without touching live voices. */
export const cancelAudioGroup = (group: string) => engine?.cancelGroup(group)
/** Seconds between scheduling a sound and hearing it; lessons subtract it when judging timing. */
export const outputLatency = () => (ctx ? ctx.baseLatency + (ctx.outputLatency || 0) : 0)
export const analyser = () => engine?.analyser

const isTrackMuted = (state: Pick<State, 'soloTrackId'>, track: Track) =>
  state.soloTrackId ? track.id !== state.soloTrackId : track.muted

function applyMix(target: Engine, state: State) {
  const [tone, resonance, attack, release, reverb, delay, keysVolume, padsVolume] = state.knobs
  for (const track of state.tracks) {
    const isDrums = track.kind === 'drums'
    const group = isDrums ? padsVolume : keysVolume
    target.setVolume(track.id, isTrackMuted(state, track) ? 0 : track.volume * group * 1.25)
    target.setSends(track.id, isDrums ? reverb * 0.35 : reverb * 0.9, isDrums ? 0 : delay * 0.7)
    if (!isDrums) target.setShape(track.id, { tone, resonance, attack, release })
  }
  target.setTempo(state.bpm)
}

export function refreshMix() {
  if (engine) applyMix(engine, get())
}

export function toggleSolo(trackId: string) {
  set((state) => ({ soloTrackId: state.soloTrackId === trackId ? null : trackId }))
  refreshMix()
}

let toastTimer: ReturnType<typeof setTimeout> | undefined
let toastSeq = 0
function showToast(key: 'trackCleared' | 'loopCleared' | 'freshStarted', undo = true) {
  clearTimeout(toastTimer)
  const id = ++toastSeq
  set({ toast: { id, key, undo } })
  toastTimer = setTimeout(() => {
    if (get().toast?.id === id) set({ toast: null })
  }, 4500)
}
export const dismissToast = () => {
  clearTimeout(toastTimer)
  set({ toast: null })
}

// ---------- visual feedback without re-rendering on every scheduled note ----------

function flash(kind: 'pad' | 'key', id: number, time: number, seconds: number) {
  const delay = Math.max(0, (time - audioTime()) * 1000)
  setTimeout(() => {
    for (const element of document.querySelectorAll(`[data-${kind}="${id}"]`)) {
      element.classList.add('lit')
      setTimeout(() => element.classList.remove('lit'), Math.max(70, seconds * 1000))
    }
  }, delay)
}

// ---------- transport ----------

const transport = { t0: 0, scheduledBeat: 0, clockNext: 0 }
const secondsPerBeat = () => 60 / get().bpm
const beatAt = (time: number) => (time - transport.t0) / secondsPerBeat()
const timeAt = (beat: number) => transport.t0 + beat * secondsPerBeat()

/** Current position in beats since the loop started. Negative during the count-in. */
export const positionBeats = () => (get().playing ? beatAt(audioTime()) : 0)

/** Notes just recorded are already sounding; this keeps the loop from re-triggering them right away. */
const skipUntil = new WeakMap<LoopNote, number>()

export function play(countIn = false) {
  audio()
  const leadBeats = countIn ? 4 : 0
  transport.t0 = audioTime() + 0.08 + leadBeats * secondsPerBeat()
  transport.scheduledBeat = -leadBeats
  arpRun = repeatRun = null
  set({ playing: true, countingIn: countIn })
  sendRealtime(0xfa)
}

export function stop() {
  finishTake()
  set({ playing: false, recording: false, countingIn: false })
  arpRun = repeatRun = null
  engine?.allNotesOff()
  sendRealtime(0xfc)
}

export const togglePlay = () => (get().playing ? stop() : play())

/** The red button: from stopped it counts one bar in, while playing it punches in or out. */
export function toggleRecord() {
  const state = get()
  if (state.recording) {
    finishTake()
    set({ recording: false })
    return
  }
  pushUndo()
  takeOffsets = []
  set({ recording: true })
  if (!state.playing) play(true)
  signal('record')
}

export function setBpm(bpm: number) {
  const next = Math.min(240, Math.max(30, Math.round(bpm)))
  if (get().playing) {
    // Keep the playhead where it is: re-anchor the loop start for the new tempo.
    const beat = beatAt(audioTime())
    set({ bpm: next })
    transport.t0 = audioTime() - beat * secondsPerBeat()
  } else {
    set({ bpm: next })
  }
  arpRun = repeatRun = null
  engine?.setTempo(next)
}

let taps: number[] = []
export function tapTempo() {
  const now = performance.now()
  taps = [...taps.filter((tap) => now - tap < 2500), now]
  if (taps.length >= 3) {
    const gaps = taps.slice(1).map((tap, i) => tap - taps[i])
    // The MPK display shows the whole number below the tapped tempo, so truncate to agree with it.
    setBpm(Math.floor(60_000 / (gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length)))
  }
  signal('tap')
}

export function setBars(bars: number) {
  const state = get()
  pushUndo()
  set({
    bars,
    tracks: state.tracks.map((track) => ({ ...track, notes: resizeNotes(track.notes, state.bars * 4, bars * 4) })),
  })
}

// ---------- undo ----------

/** Everything a loop is: notes, sound and mute per track, plus length, tempo, key and scale. */
interface Snapshot {
  bars: number
  bpm: number
  key: number
  scale: ScaleId
  notes: Record<string, LoopNote[]>
  sounds: Record<string, string>
  muted: Record<string, boolean>
}
const undoStack: Snapshot[] = []
const redoStack: Snapshot[] = []
const snapshot = (): Snapshot => {
  const state = get()
  return {
    bars: state.bars,
    bpm: state.bpm,
    key: state.key,
    scale: state.scale,
    notes: Object.fromEntries(state.tracks.map((track) => [track.id, track.notes])),
    sounds: Object.fromEntries(state.tracks.map((track) => [track.id, track.sound])),
    muted: Object.fromEntries(state.tracks.map((track) => [track.id, track.muted])),
  }
}
function restore(snap: Snapshot) {
  set((state) => ({
    bars: snap.bars,
    key: snap.key,
    scale: snap.scale,
    tracks: state.tracks.map((track) => ({
      ...track,
      notes: snap.notes[track.id] ?? track.notes,
      sound: snap.sounds[track.id] ?? track.sound,
      muted: snap.muted[track.id] ?? track.muted,
    })),
  }))
  if (snap.bpm !== get().bpm) setBpm(snap.bpm)
  refreshMix()
}
const syncUndo = () => set({ canUndo: undoStack.length > 0, canRedo: redoStack.length > 0 })

function pushUndo() {
  undoStack.push(snapshot())
  if (undoStack.length > 50) undoStack.shift()
  redoStack.length = 0
  syncUndo()
}

export function undo() {
  const previous = undoStack.pop()
  if (!previous) return
  redoStack.push(snapshot())
  restore(previous)
  syncUndo()
}

export function redo() {
  const next = redoStack.pop()
  if (!next) return
  undoStack.push(snapshot())
  restore(next)
  syncUndo()
}

export function clearTrack(id: string) {
  pushUndo()
  updateTrack(id, { notes: [] })
  showToast('trackCleared', true)
}

export function clearAll() {
  pushUndo()
  set((state) => ({ tracks: state.tracks.map((track) => ({ ...track, notes: [] })), presetId: null }))
  showToast('loopCleared', true)
}

/** Edit mode: move the selected notes of a track in time. One undo step per move. */
export function moveNotes(trackId: string, indices: ReadonlySet<number>, delta: number) {
  const state = get()
  const track = state.tracks.find((t) => t.id === trackId)
  if (!track || indices.size === 0 || delta === 0) return
  pushUndo()
  updateTrack(trackId, { notes: shiftNotes(track.notes, indices, delta, loopBeats(state)) })
}

/** Edit mode: delete the selected notes of a track. */
export function deleteNotes(trackId: string, indices: ReadonlySet<number>) {
  const track = get().tracks.find((t) => t.id === trackId)
  if (!track || indices.size === 0) return
  pushUndo()
  updateTrack(trackId, { notes: removeNotes(track.notes, indices) })
}

/** Plays one loop note on its own, so a note can be identified by ear while editing. */
export function previewNote(track: Track, note: LoopNote) {
  const engine = audio()
  if (track.kind === 'drums') engine.drum(track.id, track.sound, note.note, note.velocity)
  else engine.playNote(track.id, track.sound, note.note, note.velocity, audioTime(), Math.min(0.6, note.duration * secondsPerBeat()))
}

/**
 * Replaces the loop with a starter loop: beat, chords, bass and lead, with the
 * style's tempo, key and sounds. The previous notes stay one undo away.
 */
export function loadPreset(id: string) {
  const spec = presetById(id)
  if (!spec) return
  stop()
  pushUndo()
  const built = buildPreset(spec)
  const [drums, ...layers] = get().tracks
  const parts = [built.chords, built.bass, built.lead]
  set({
    bars: PRESET_BARS,
    key: spec.key,
    scale: spec.scale,
    armed: layers[0].id,
    soloTrackId: null,
    presetId: spec.id,
    tracks: [
      { ...drums, sound: spec.kit, muted: false, notes: built.drums },
      ...layers.map((track, i) => ({ ...track, sound: spec.sounds[i], muted: false, notes: parts[i] ?? [] })),
    ],
    lcd: { big: spec.name, sub: `${spec.bpm} BPM` },
  })
  setBpm(spec.bpm)
  refreshMix()
  play()
  signal('preset')
}

/**
 * Back to an empty loop with the default sounds, tempo and key. What was there
 * stays one undo away (notes and loop length).
 */
export function startFresh() {
  stop()
  pushUndo()
  set({
    tracks: defaultTracks(), armed: 'keys1', soloTrackId: null, presetId: null, bars: 2, key: 0, scale: 'Maj',
    lastTakeOffsetMs: null, editing: false, lcd: { big: '', sub: '' },
  })
  setBpm(96)
  refreshMix()
  showToast('freshStarted', true)
  signal('fresh')
}

/** Snaps everything already recorded to the current grid. With timing assist on, lengths are tidied too. */
export function quantizeAll() {
  const state = get()
  const grid = GRIDS[state.quantize]
  if (!grid && !state.timingAssist) return
  pushUndo()
  const length = loopBeats(state)
  set({
    tracks: state.tracks.map((track) => ({
      ...track,
      notes: state.timingAssist ? tidyNotes(track.notes, grid, length, track.kind === 'drums') : quantizeNotes(track.notes, grid, length),
    })),
  })
}

// ---------- recording ----------

interface Pending {
  trackId: string
  rawBeat: number
  velocity: number
}
const pending = new Map<number, Pending>()
let takeOffsets: number[] = []

function recordable(time: number): number | null {
  const state = get()
  if (!state.recording || !state.playing) return null
  const beat = beatAt(time)
  // A hit slightly ahead of the first downbeat still belongs to it.
  return beat < -0.4 ? null : beat
}

function addNote(trackId: string, rawBeat: number, duration: number, note: number, velocity: number) {
  const state = get()
  const length = loopBeats(state)
  const grid = state.timingAssist && !GRIDS[state.quantize] ? ASSIST_GRID : GRIDS[state.quantize]
  const sixteenth = Math.round(rawBeat * 4) / 4
  takeOffsets.push(Math.abs(rawBeat - sixteenth) * secondsPerBeat() * 1000)
  const track = state.tracks.find((t) => t.id === trackId)
  if (!track) return
  const played: LoopNote = { start: quantizeBeat(rawBeat, grid, length), duration: Math.min(duration, length), note, velocity }
  const notes = state.timingAssist
    ? placeNote(track.notes, { ...played, start: rawBeat }, grid, length, track.kind === 'drums')
    : [...track.notes, played]
  const added = notes[notes.length - 1]
  if (added !== track.notes[track.notes.length - 1]) skipUntil.set(added, rawBeat + Math.max(grid, 0.25) + 0.05)
  updateTrack(trackId, { notes })
}

function finishTake() {
  const beat = beatAt(audioTime())
  for (const [note, held] of pending) addNote(held.trackId, held.rawBeat, Math.max(0.1, beat - held.rawBeat), note, held.velocity)
  pending.clear()
  if (takeOffsets.length >= 4) {
    set({ lastTakeOffsetMs: takeOffsets.reduce((sum, o) => sum + o, 0) / takeOffsets.length })
  }
  takeOffsets = []
}

// ---------- scheduler ----------

const LOOKAHEAD = 0.12
interface StepRun {
  origin: number
  index: number
}
let arpRun: StepRun | null = null
let repeatRun: StepRun | null = null
const arpeggiator = new Arpeggiator()
let arpHeld: number[] = []
let arpKeysDown = 0
const heldPads = new Map<number, number>()

/** Start of the next step run: on the transport grid while playing, immediately otherwise. */
function startRun(stepBeats: number): StepRun {
  const now = audioTime()
  if (!get().playing) return { origin: now + 0.01, index: 0 }
  const index = Math.max(0, Math.ceil(beatAt(now + 0.005) / stepBeats))
  return { origin: transport.t0, index }
}

function tick() {
  if (!engine || !ctx) return
  const state = get()
  const now = ctx.currentTime
  const horizon = now + LOOKAHEAD

  if (state.playing) {
    const from = transport.scheduledBeat
    const until = beatAt(horizon)
    for (let beat = Math.ceil(from - 1e-9); beat < until; beat++) {
      if (state.metronome || beat < 0) engine.click(timeAt(beat), ((beat % 4) + 4) % 4 === 0)
    }
    if (state.countingIn && beatAt(now) >= 0) set({ countingIn: false })
    const length = loopBeats(state)
    for (const track of state.tracks) {
      if (isTrackMuted(state, track)) continue
      for (const note of notesInWindow(track.notes, Math.max(0, from), until, length)) {
        if ((skipUntil.get(note.source) ?? -Infinity) > note.at) continue
        const time = timeAt(note.at)
        if (track.kind === 'drums') {
          engine.drum(track.id, track.sound, note.note, note.velocity, time)
          flash('pad', note.note, time, 0.09)
        } else {
          engine.playNote(track.id, track.sound, note.note, note.velocity, time, note.duration * secondsPerBeat())
          if (track.id === state.armed) flash('key', note.note, time, note.duration * secondsPerBeat())
        }
      }
    }
    transport.scheduledBeat = until
  }

  runArp(state, horizon)
  runRepeat(state, horizon)
  runClock(state, now, horizon)
}

function runArp(state: State, horizon: number) {
  if (!state.arpOn || arpHeld.length === 0) {
    if (arpRun) arpeggiator.reset()
    arpRun = null
    return
  }
  const stepBeats = divisionBeats(state.arp.division)
  arpRun ??= startRun(stepBeats)
  const track = armedTrack(state)
  const stepSeconds = stepBeats * secondsPerBeat()
  for (;;) {
    const time = arpRun.origin + stepStart(arpRun.index, stepBeats, state.arp.swing) * secondsPerBeat()
    if (time >= horizon) break
    const event = arpeggiator.next(arpHeld, state.arp, arpRun.index)
    arpRun.index++
    if (!event) continue
    const hits = event.ratchet ? [0, stepSeconds / 2] : [0]
    const seconds = (event.ratchet ? stepSeconds / 2 : stepSeconds) * event.gate
    for (const offset of hits) {
      for (const note of event.notes) {
        const velocity = Math.min(1, 0.7 * event.velocityScale)
        engine!.playNote(track.id, track.sound, note, velocity, time + offset, seconds)
        flash('key', note, time + offset, seconds)
        const beat = recordable(time + offset)
        if (beat !== null) addNote(track.id, beat, seconds / secondsPerBeat(), note, velocity)
      }
    }
  }
}

function runRepeat(state: State, horizon: number) {
  if (!state.noteRepeat || heldPads.size === 0) {
    repeatRun = null
    return
  }
  const stepBeats = divisionBeats(state.repeatDivision)
  repeatRun ??= startRun(stepBeats)
  for (;;) {
    const time = repeatRun.origin + stepStart(repeatRun.index, stepBeats, state.arp.swing) * secondsPerBeat()
    if (time >= horizon) break
    repeatRun.index++
    // Pressure on the pad, when the device sends it, sets how hard the repeats hit.
    for (const [index, velocity] of heldPads) soundPad(index, state.padPressure > 0 ? state.padPressure : velocity, time)
  }
}

// ---------- MIDI clock out ----------

let outputs: MIDIOutput[] = []
const midiTimestamp = (time: number) => performance.now() + (time - audioTime()) * 1000

function sendRealtime(status: number) {
  if (!get().clockOut) return
  for (const output of outputs) output.send([status])
}

/** 24 pulses per beat so the MPK's arpeggiator and Note Repeat (Clock: Ext) follow the app's tempo. */
function runClock(state: State, now: number, horizon: number) {
  if (!state.clockOut || outputs.length === 0) return
  const pulse = secondsPerBeat() / 24
  if (transport.clockNext < now) transport.clockNext = now
  while (transport.clockNext < horizon) {
    for (const output of outputs) output.send([0xf8], midiTimestamp(transport.clockNext))
    transport.clockNext += pulse
  }
}

// ---------- playing: keys ----------

const heldKeys = new Map<string, { trackId: string; notes: number[] }>()
const recentKeys: PlayedNote[] = []
const recentPads: PlayedNote[] = []
const remember = (list: PlayedNote[], note: number, velocity: number) => {
  list.push({ note, velocity, time: performance.now() })
  if (list.length > 32) list.shift()
}

function startNote(trackId: string, sound: string, note: number, velocity: number) {
  audio().noteOn(trackId, sound, note, velocity)
  const beat = recordable(audioTime())
  if (beat !== null) pending.set(note, { trackId, rawBeat: beat, velocity })
  set((s) => ({ activeKeys: [...s.activeKeys.filter((n) => n !== note), note] }))
}

function endNote(trackId: string, note: number) {
  engine?.noteOff(trackId, note)
  const held = pending.get(note)
  if (held) {
    pending.delete(note)
    addNote(held.trackId, held.rawBeat, Math.max(0.1, beatAt(audioTime()) - held.rawBeat), note, held.velocity)
  }
  set((s) => ({ activeKeys: s.activeKeys.filter((n) => n !== note) }))
}

function showOnDisplay(notes: number[], state: State) {
  if (notes.length > 1) {
    const numeral = romanNumeral(notes, state.key, state.scale)
    set({ lcd: { big: chordName(notes), sub: [numeral, notes.map(noteLabel).join(' ')].filter(Boolean).join(' · ') } })
  } else {
    set({ lcd: { big: noteLabel(notes[0]), sub: '' } })
  }
}

/** `shifted` plays the configured inversion, like SHIFT + key on the hardware. */
export function keyDown(raw: number, velocity: number, source: InputSource, shifted = false) {
  const state = get()
  audio()
  const id = `${source}:${raw}`
  if (heldKeys.has(id)) keyUp(raw, source)
  // The device applies its own octave, scale, chord and arp before sending; only on-screen
  // and computer-keyboard playing needs them from the app, unless the user opts in.
  const processed = source === 'ui' || state.processMidi
  let note = raw + state.transpose + (source === 'ui' ? state.octave * 12 : 0)
  let notes = [note]
  if (processed && (state.scaleOn || state.chordOn)) {
    const snapped = snapToScale(note, state.key, state.scale, state.nonScale)
    if (snapped === null) return
    note = snapped
    notes = state.chordOn
      ? chordFor(note, { type: state.chordType, key: state.key, scale: state.scale, inversion: shifted ? state.inversion || 1 : 0 })
      : [note]
  }
  notes = notes.filter((n) => n >= 0 && n <= 127)
  if (notes.length === 0) return
  remember(recentKeys, note, velocity)
  showOnDisplay(notes, state)

  const track = armedTrack(state)
  const frozen = state.freeze && state.latch && arpHeld.length > 0 && arpKeysDown === 0
  if (processed && state.arpOn && !frozen) {
    if (state.latch && arpKeysDown === 0) arpHeld = []
    arpKeysDown++
    arpHeld = [...arpHeld, ...notes.filter((n) => !arpHeld.includes(n))]
    heldKeys.set(id, { trackId: track.id, notes: [] })
    arpNotesByKey.set(id, notes)
  } else {
    for (const n of notes) startNote(track.id, track.sound, n, velocity)
    heldKeys.set(id, { trackId: track.id, notes })
  }
  emit({ type: 'key', note, notes, velocity, held: [...[...heldKeys.values()].flatMap((h) => h.notes), ...[...arpNotesByKey.values()].flat()] })
}

const arpNotesByKey = new Map<string, number[]>()

export function keyUp(raw: number, source: InputSource) {
  const id = `${source}:${raw}`
  const entry = heldKeys.get(id)
  if (!entry) return
  heldKeys.delete(id)
  for (const note of entry.notes) endNote(entry.trackId, note)
  const arpNotes = arpNotesByKey.get(id)
  if (arpNotes) {
    arpNotesByKey.delete(id)
    arpKeysDown = Math.max(0, arpKeysDown - 1)
    if (!get().latch) arpHeld = arpHeld.filter((n) => !arpNotes.includes(n))
  }
  emit({ type: 'keyUp', held: [...[...heldKeys.values()].flatMap((h) => h.notes), ...[...arpNotesByKey.values()].flat()] })
}

/** Releases all held on-screen / computer-keyboard notes and pads (e.g. when the window loses focus). */
export function releaseAllUiInputs() {
  for (const id of [...heldKeys.keys()]) {
    if (id.startsWith('ui:')) keyUp(Number(id.slice(3)), 'ui')
  }
  for (const index of [...get().activePads]) padUp(index)
}

export function setArp(on: boolean) {
  set({ arpOn: on })
  if (!on) clearArp()
  signal(on ? 'arpOn' : 'arpOff')
}

export function setLatch(on: boolean) {
  set({ latch: on })
  if (!on && arpKeysDown === 0) clearArp()
}

function clearArp() {
  arpHeld = []
  arpKeysDown = 0
  arpNotesByKey.clear()
}

// ---------- playing: pads ----------

function soundPad(index: number, velocity: number, time = audioTime()) {
  const state = get()
  const track = drumTrack(state)
  audio().drum(track.id, track.sound, index, velocity, time)
  flash('pad', index, time, 0.09)
  const beat = recordable(time)
  if (beat !== null) addNote(track.id, beat, 0.25, index, velocity)
}

/** `index` is 0-15 across both banks. */
export function padDown(index: number, velocity: number) {
  const state = get()
  const level = state.fullLevel ? 1 : velocity
  remember(recentPads, index, level)
  if (state.noteRepeat) heldPads.set(index, level)
  else soundPad(index, level)
  set((s) => ({ activePads: [...s.activePads.filter((p) => p !== index), index], lcd: { big: PAD_NAMES[index], sub: `Pad ${(index % 8) + 1} · Bank ${index < 8 ? 'A' : 'B'}` } }))
  emit({ type: 'pad', index, velocity: level })
}

export function padUp(index: number) {
  heldPads.delete(index)
  set((s) => ({ activePads: s.activePads.filter((p) => p !== index), padPressure: heldPads.size ? s.padPressure : 0 }))
}

export function setKnob(index: number, value: number) {
  const clamped = Math.min(1, Math.max(0, value))
  set((state) => ({
    knobs: state.knobs.map((v, i) => (i === index ? clamped : v)),
    lcd: { big: `${Math.round(clamped * 100)}%`, sub: KNOB_LABELS[KNOBS[index]][state.lang] },
  }))
  refreshMix()
  signal('knob')
}

export function resetKnob(index: number) {
  setKnob(index, DEFAULT_KNOBS[index])
}

export function setOctave(octave: number) {
  set({ octave: Math.min(4, Math.max(-4, octave)) })
  signal('octave')
}

export function selectSound(trackId: string, sound: string) {
  updateTrack(trackId, { sound })
  signal('sound')
}

// ---------- actions shared by on-screen buttons, shortcuts and learned hardware buttons ----------

export function runAction(id: ActionId) {
  const state = get()
  switch (id) {
    case 'play': return togglePlay()
    case 'record':
    case 'overdub': return toggleRecord()
    // The loop always repeats here, so LOOP steps through its length instead: 1, 2, 4, 8 bars.
    case 'loop': return setBars(state.bars >= 8 ? 1 : state.bars * 2)
    case 'undo': return undo()
    case 'redo': return redo()
    case 'tapTempo': return tapTempo()
    case 'metronome': return set({ metronome: !state.metronome })
    case 'quantize': return quantizeAll()
    case 'bank': set({ bank: 1 - state.bank }); return signal('bank')
    case 'noteRepeat': set({ noteRepeat: !state.noteRepeat }); return signal('noteRepeat')
    case 'fullLevel': return set({ fullLevel: !state.fullLevel })
  }
}

// ---------- coach ----------

function refreshTip() {
  const state = get()
  if (state.mode !== 'beginner' || state.recording) return
  const tip = suggest({
    recentKeys,
    recentPads,
    tracks: state.tracks,
    bassTracks: state.tracks.filter((track) => track.kind === 'keys' && instrumentById(track.sound).category === 'bass').map((track) => track.id),
    key: state.key,
    scale: state.scale,
    scaleOn: state.scaleOn,
    chordOn: state.chordOn,
    arpOn: state.arpOn,
    playing: state.playing,
    metronome: state.metronome,
    quantizeOn: state.quantize !== 'off',
    lastTakeOffsetMs: state.lastTakeOffsetMs,
    deviceConnected: state.inputs.length > 0,
    lessonsDone: Object.keys(state.lessonsDone).length,
  })
  if (tip.id !== state.tip.id || tip.action !== state.tip.action) set({ tip })
}

// ---------- MIDI in ----------

let midiAccess: MIDIAccess | undefined

export async function connectMidi() {
  if (!('requestMIDIAccess' in navigator)) return set({ midiStatus: 'unsupported' })
  try {
    // SysEx is only read (shown in the monitor); the app works the same without it.
    midiAccess = await navigator.requestMIDIAccess({ sysex: true }).catch(() => navigator.requestMIDIAccess({ sysex: false }))
  } catch {
    return set({ midiStatus: 'denied' })
  }
  midiAccess.onstatechange = attachPorts
  attachPorts()
  set({ midiStatus: 'ready' })
}

function attachPorts() {
  if (!midiAccess) return
  const describe = (port: MIDIPort): PortInfo => ({ id: port.id, name: port.name ?? port.id, role: portRole(port.name ?? '') })
  const inputs = [...midiAccess.inputs.values()].filter((port) => port.state === 'connected')
  set({ portBusy: false })
  for (const input of inputs) {
    const role = portRole(input.name ?? '')
    input.onmidimessage = (message) => message.data && handleMidi(message.data, role, input.id)
    // On Windows a port another program holds exclusively (a DAW, usually) fails to open.
    input.open().catch(() => set({ portBusy: true }))
  }
  // Clock goes to the port that carries performance data; the DIN and control ports are left alone.
  outputs = [...midiAccess.outputs.values()].filter((port) => port.state === 'connected' && portRole(port.name ?? '') === 'performance')
  // The screen is driven through the DAW port: "MIDIOUT2 (MPK mini IV)" on Windows, "... DAW Port" on macOS.
  const live = [...midiAccess.outputs.values()].filter((port) => port.state === 'connected')
  setDisplayOutput(midiAccess.sysexEnabled ? live.find((port) => /MIDIOUT2|daw/i.test(port.name ?? '')) : undefined)
  set({ inputs: inputs.map(describe), outputs: [...midiAccess.outputs.values()].map(describe) })
}

type Role = ReturnType<typeof portRole>
const hex = (data: Uint8Array) => [...data.slice(0, 20)].map((byte) => byte.toString(16).padStart(2, '0')).join(' ')

/** The MPK repeats its control messages on more than one port; the copy from another port is dropped. */
let lastControl = { key: '', port: '', time: 0 }
function isEcho(data: Uint8Array, portId: string): boolean {
  const key = data.join(',')
  const now = performance.now()
  const echo = key === lastControl.key && portId !== lastControl.port && now - lastControl.time < 40
  if (!echo) lastControl = { key, port: portId, time: now }
  return echo
}

let clockPulses: number[] = []
/** Shows the device tempo when it sends MIDI clock. Skipped while the app is the clock source. */
function followClock() {
  if (get().clockOut) return
  const now = performance.now()
  if (clockPulses.length && now - clockPulses[clockPulses.length - 1] > 500) clockPulses = []
  clockPulses.push(now)
  if (clockPulses.length > 49) clockPulses.shift()
  if (clockPulses.length % 24 !== 1) return
  const bpm = clockBpm(clockPulses)
  if (bpm && Math.abs(bpm - get().bpm) >= 1) setBpm(bpm)
}

// Backstop for Chords mode in case a report is missed: one key that sends three or more
// notes in the same instant can only be the device building a chord.
let burst = { time: 0, size: 0 }
function watchChordMode() {
  const now = performance.now()
  if (now - burst.time < 4) {
    if (++burst.size === 3 && !get().chordOn) set({ chordOn: true })
  } else {
    burst.size = 1
  }
  burst.time = now
}

/**
 * The octave report is a raw number. Which value means "octave 0" is taken as 4 (a 0-8 range)
 * until the notes prove otherwise: a key outside the expected window right after a report
 * shows the real centre, and from then on reports are exact.
 */
let octaveCentre = 4
let lastOctaveReport: number | null = null

function handleSysex(data: Uint8Array) {
  const message = parseAkaiSysex(data)
  if (message?.id === DISPLAY.screenStatus && message.payload.length === 0) return answerScreenQuery()
  const report = message && readDeviceReport(message)
  if (!report) return
  const state = get()
  if (report.kind === 'padMode') {
    set({ padMode: report.mode, lcd: { big: report.mode, sub: 'Pad mode' } })
  } else if (report.kind === 'bank') {
    set({ bank: report.bank })
    signal('bank')
  } else if (report.kind === 'octave') {
    lastOctaveReport = report.value
    set({ octave: octaveFromReport(report.value, octaveCentre) })
    signal('octave')
  } else if (report.parameter === DEVICE_PARAM.chord) {
    // The device sends the same report when Chords mode goes on and when it goes off, so each one flips the state.
    set({ chordOn: !state.chordOn })
    signal('chord')
  } else if (report.parameter === DEVICE_PARAM.scale) {
    set({ scaleOn: !state.scaleOn })
    signal('scale')
  }
}

/** The controller's own SHIFT button, tracked so transport buttons do their second function. */
let deviceShift = false

function browseSound(delta: number) {
  const state = get()
  if (deviceShift) {
    const drums = drumTrack(state)
    const index = KITS.findIndex((kit) => kit.id === drums.sound)
    const kit = KITS[(index + Math.sign(delta) + KITS.length) % KITS.length]
    selectSound(drums.id, kit.id)
    return set({ lcd: { big: kitById(kit.id).name, sub: 'Pads' } })
  }
  const track = armedTrack(state)
  const index = INSTRUMENTS.findIndex((instrument) => instrument.id === track.sound)
  const instrument = INSTRUMENTS[(index + Math.sign(delta) + INSTRUMENTS.length) % INSTRUMENTS.length]
  selectSound(track.id, instrument.id)
  set({ lcd: { big: instrumentById(instrument.id).name, sub: '' } })
}

function armNextLayer() {
  const state = get()
  const layers = state.tracks.filter((track) => track.kind === 'keys')
  const next = layers[(layers.findIndex((track) => track.id === state.armed) + 1) % layers.length]
  set({ armed: next.id, lcd: { big: instrumentById(next.sound).name, sub: '' } })
}

/** SHIFT turns four transport buttons into the function printed under them. */
const SHIFTED: Partial<Record<ActionId, ActionId>> = { undo: 'redo', tapTempo: 'metronome', record: 'quantize' }

function handleMidi(data: Uint8Array, role: Role, portId: string) {
  const state = get()
  if (data[0] === 0xf0) {
    if (role === 'control' && isEcho(data, portId)) return
    if (state.view === 'setup') set({ monitor: [`${role.padEnd(11)} SysEx    ${hex(data)}`, ...state.monitor].slice(0, 40) })
    return handleSysex(data)
  }
  const event = parseMidi(data)
  if (!event) return
  if (event.type === 'clock') return followClock()
  if (role === 'control' && isEcho(data, portId)) return
  if (state.view === 'setup') {
    set({ monitor: [`${role.padEnd(11)} ${describeEvent(event)}`, ...state.monitor].slice(0, 40) })
  }
  if (state.learn) {
    learn(event, role)
    return
  }
  const resolved = resolve(event, role, state.mapping)
  if (!resolved) return
  switch (resolved.target) {
    case 'key':
      if (!resolved.on) return keyUp(resolved.note, 'midi')
      if (!state.processMidi) {
        watchChordMode()
        const octave = inferOctave(resolved.note, state.octave)
        if (octave !== state.octave) {
          if (lastOctaveReport !== null) octaveCentre = lastOctaveReport - octave
          set({ octave })
        }
      }
      return keyDown(resolved.note, resolved.velocity / 127, 'midi')
    case 'pad': {
      if (!resolved.on) return padUp(resolved.index)
      // With SHIFT held the pads are mode switches on the device, which reports them over SysEx.
      if (deviceShift) return
      if (Math.floor(resolved.index / 8) !== state.bank) set({ bank: Math.floor(resolved.index / 8) })
      return padDown(resolved.index, resolved.velocity / 127)
    }
    case 'padPressure':
      return set({ padPressure: resolved.value / 127 })
    case 'knob':
      // Relative knobs report how fast they turn; a slow turn is fine control, a fast one sweeps.
      return setKnob(resolved.index, resolved.relative ? state.knobs[resolved.index] + resolved.value * 0.012 : resolved.value / 127)
    case 'action':
      return runAction((deviceShift && SHIFTED[resolved.id]) || resolved.id)
    case 'shift':
      deviceShift = resolved.on
      return set({ shift: resolved.on })
    case 'encoder':
      return browseSound(resolved.delta)
    case 'encoderPush':
      return armNextLayer()
    case 'step':
      return setBpm(state.bpm + resolved.direction * (deviceShift ? 10 : 1))
    case 'pitchbend':
      set({ bend: resolved.value })
      signal('wheel')
      return audio().setBend(resolved.value)
    case 'mod':
      set({ mod: resolved.value / 127 })
      signal('wheel')
      return audio().setMod(resolved.value / 127)
    case 'sustain':
      set({ sustain: resolved.on })
      return audio().setSustain(resolved.on)
    case 'program':
      return selectSound(state.armed, INSTRUMENTS[resolved.program % INSTRUMENTS.length].id)
    case 'transport':
      return
  }
}

function learn(event: NonNullable<ReturnType<typeof parseMidi>>, role: Role) {
  const state = get()
  const step = learnStep(state.mapping, state.learn!, event, role)
  if (step) set({ mapping: step.mapping, learn: step.next })
}

// ---------- samples, files and export ----------

export async function loadPadSample(index: number, file: File): Promise<boolean> {
  try {
    const buffer = await audio().ctx.decodeAudioData(await file.arrayBuffer())
    sampleBuffers.set(index, buffer)
    audio().setSample(index, buffer)
    set((state) => ({ sampleNames: { ...state.sampleNames, [index]: file.name } }))
    return true
  } catch {
    return false
  }
}

export function clearPadSample(index: number) {
  sampleBuffers.delete(index)
  engine?.setSample(index, null)
  set((state) => {
    const { [index]: _removed, ...rest } = state.sampleNames
    return { sampleNames: rest }
  })
}

function download(blob: Blob, name: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 5000)
}

const SONG_KEYS = ['bpm', 'bars', 'tracks', 'armed', 'key', 'scale', 'knobs', 'quantize'] as const

export function saveSong() {
  const state = get()
  const song = { format: 'compas-song', version: 1, ...Object.fromEntries(SONG_KEYS.map((key) => [key, state[key]])) }
  download(new Blob([JSON.stringify(song)], { type: 'application/json' }), 'loop.compas.json')
}

export async function openSong(file: File): Promise<boolean> {
  try {
    const validated = validateSong(JSON.parse(await file.text()))
    if (!validated) return false
    stop()
    pushUndo()
    const { bpm, ...rest } = validated
    set({ ...rest, soloTrackId: null, presetId: null, editing: false })
    if (bpm !== undefined) setBpm(bpm)
    refreshMix()
    return true
  } catch {
    return false
  }
}

export function exportMidi() {
  const state = get()
  download(new Blob([toMidiFile(state.tracks, state.bpm, state.mapping.padNotes) as BlobPart], { type: 'audio/midi' }), 'loop.mid')
}

/** Renders the loop offline (faster than real time) and saves it as a WAV file. */
export async function exportWav(repeats = 2) {
  const state = get()
  const beat = 60 / state.bpm
  const length = loopBeats(state)
  const seconds = length * repeats * beat + 2.5
  const offline = new OfflineAudioContext(2, Math.ceil(seconds * 44100), 44100)
  const renderer = new Engine(offline)
  applyMix(renderer, state)
  for (const [index, buffer] of sampleBuffers) renderer.setSample(index, buffer)
  for (const track of state.tracks as Track[]) {
    if (isTrackMuted(state, track)) continue
    for (const note of notesInWindow(track.notes, 0, length * repeats, length)) {
      const time = 0.05 + note.at * beat
      if (track.kind === 'drums') renderer.drum(track.id, track.sound, note.note, note.velocity, time)
      else renderer.playNote(track.id, track.sound, note.note, note.velocity, time, note.duration * beat)
    }
  }
  download(encodeWav(await offline.startRendering()), 'loop.wav')
}
