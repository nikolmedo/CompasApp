import { Engine, encodeWav } from '../audio/engine'
import type { OfflineNote } from '../audio/pluginRack'
import { banksFor, loadBanks } from '../audio/samples'
import { userSound } from '../core/userSounds'
import { DRUM_GATE_SECONDS, drumNote, isPluginSound, paramLabel, quantizeParam, soundChoices, validPluginStates, type KnobParam } from '../core/plugins'
import { INSTRUMENTS, instrumentById, kitById, KITS, padNameOf, recommendedKnobs, soundName } from '../audio/sounds'
import {
  addGrooveTrack, addPart, addSlot, clearStep, removeGrooveTrack, mapTrackKnobs, partChanges, setPartKnobs, syncKnobs, clearTrack as clearGrooveRow, GROOVE_STEPS, grooveEvents, grooveSolo, withoutRecorded, moveSlot, PAGE_STEPS, partLength, patchTrack, positionAt, removePart, removeSlot, renamePart,
  selectPart, setPartLength, setRepeats, setStepNotes, setStepOptions, setTrackLength, setTrackSwing, trackLength, songSteps, stepsOf, toggleHit, toggleSplit, grooveTrackSilent, type Groove, type GrooveEvent, type GrooveLength, type StepOptions, type GrooveTrack,
} from '../core/groove'
import { Arpeggiator, divisionBeats, stepStart } from '../core/arp'
import { automatedKnobs, automatedKnobsOf, automationPosition, automationSamples, clearAutomation, MIX_KNOBS, thinAutomation, writeAutomation, type AutomationSample } from '../core/automation'
import { clockPorts, metronomeMessages, nextTempo, phaseShift, pulseTempo, PULSES_PER_BEAT } from '../core/clock'
import { findOutPort, noteOffBytes, noteOnBytes, sameMidiOut, soundsInApp, validMidiOut, type MidiOut } from '../core/midiOut'
import { repeatVelocity } from '../core/pressure'
import { suggest, type PlayedNote } from '../core/coach'
import {
  addLayer, ASSIST_GRID, assistTake, removeLayer, catchUp, drumSteps, duplicateNotes, firstTakeBars, GRIDS, magneticBeat, MAX_BARS, STEPS_PER_BAR, notesInWindow, placeNote, quantizeBeat, quantizeNotes, removeNotes, resizeNotes, shiftNotes, stretchNotes, tidyNotes, toggleDrumStep, toMidiFile, SONG_EXTENSION, validateSong, type LoopNote, type SongKind, type TakeHit, type Track, type TrackKind,
} from '../core/loop'
import {
  clockBpm, describeEvent, DEVICE_PARAM, identityVersion, IDENTITY_REQUEST, inferOctave, isOpenMpk4, isScreenPort, learnStep, octaveFromReport, parseAkaiSysex, parseIdentityReply, parseMidi, portRole, readDeviceReport, resolve,
  type ActionId,
} from '../core/mapping'
import { buildPreset, PRESET_BARS, presetById } from '../core/presets'
import { chordFor, chordName, chordPad, FOLLOW_OFF, followNote, followStep, mapKey, noteLabel, romanNumeral, type FollowState, type ScaleId } from '../core/theory'
import { DISPLAY } from '../core/display'
import { generateTrack, MUTATE_DEFAULT, mutateTrack, withRow } from '../core/generate'
import { seededRandom } from '../core/grooveSteps'
import { densityDivision, shimmerEchoes, strumNotes, stutterBeats, swellRamp, swellVelocity, wheelOf, type WheelMode } from '../core/wheelFx'
import { KNOB_LABELS, STRINGS } from '../i18n/strings'
import { answerScreenQuery, blinkBeat, flashPadLight, handBackDevice, setDisplayOutput } from './deviceDisplay'
import { helperAccess, webAccess, type AccessLike, type OutputLike, type PortLike } from './midiHelper'
import { padPlayOf, stepBarOf } from './padLook'
import { attachPlugins, capturePluginStates, pluginChannels, renderChannelOffline, reopenPlugins, setPluginParam } from './plugins'
import {
  armedTrack, DEFAULT_KNOBS, defaultGroove, defaultTracks, drumTrack, get, grooveCursor, grooveDrumKnobs, grooveKnob, grooveKnobIndex, grooveKnobs, grooveSynthIndex, KNOBS, withDrumKnobs, knobValue, layerKnobs, loopBeats, PADS_VOLUME_KNOB, pluginKnob, set, updateTrack, useStore, withSound,
  type PortInfo, type State, type View,
} from './store'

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
    attachPlugins(engine, ctx)
    applyMix(engine, get())
    void loadBanks(banksInUse(get()))
    setInterval(tick, 25)
    setInterval(refreshTip, 1500)
  }
  if (ctx!.state === 'suspended') void ctx!.resume()
  return engine
}

export const audioTime = () => ctx?.currentTime ?? 0

/** Sample banks the loop layers and the Groove pattern play, so they load before their first note. */
function banksInUse(state: State): string[] {
  const loop = state.tracks.flatMap((track) => banksFor(track.kind, track.sound))
  const groove = state.groove.tracks.flatMap((track) => (track.kind === 'synth' ? banksFor('synth', track.sound) : []))
  return [...new Set([...loop, ...groove, ...banksFor('drums', state.groove.kit)])]
}

// The engine, and with it the plugin rack, would otherwise start at the first note, so a layer's plugin and its
// window would wait until something is played on it. Once the installed plugins are known (main can only open a
// listed one) and any layer uses one, the engine starts and the rack opens them. Electron needs no gesture for audio.
useStore.subscribe((state) => {
  if (!engine && state.pluginScan === 'ready' && pluginChannels(state).size > 0) audio()
})

useStore.subscribe((state, previous) => {
  if (engine && (state.tracks !== previous.tracks || state.groove !== previous.groove)) void loadBanks(banksInUse(state))
})

// Plugins take seconds to open, so layers that play one start opening them as soon as the host has listed its plugins,
// not at the first note. The context may stay suspended until the first gesture; the instances open regardless.
useStore.subscribe((state) => {
  if (!engine && state.pluginScan === 'ready' && pluginChannels(state).size > 0) audio()
})
/** Stops scheduled one-shot audio in a named group (e.g. lesson demos) without touching live voices. */
export const cancelAudioGroup = (group: string) => engine?.cancelGroup(group)
/** Seconds between scheduling a sound and hearing it; lessons subtract it when judging timing. */
export const outputLatency = () => (ctx ? ctx.baseLatency + (ctx.outputLatency || 0) : 0)
export const analyser = () => engine?.analyser

const GROOVE_DRUMS = 'groove:drums'
const grooveChannel = (track: GrooveTrack) => `groove:${track.id}`
/** Groove's drums sit this much above their volume knob, as loud as they were when one knob set them all. */
const DRUM_LEVEL = 1.1

/**
 * Where a Groove drum track's hit plays: its own channel, so its knobs shape it alone. A plugin kit is one instance on
 * the shared kit channel, so there the track's volume scales the hit's velocity (it can lower a track, not raise it).
 */
function grooveDrumHit(state: State, track: GrooveTrack, pad: number, velocity: number, part = state.groove.part, at?: PlayPoint): { channel: string; velocity: number } {
  if (!isPluginSound(state.groove.kit) || sampleBuffers.has(pad)) return { channel: grooveChannel(track), velocity }
  const index = state.groove.tracks.findIndex((t) => t.id === track.id)
  const volume = grooveKnobsAt(state, index, part, at)[KNOBS.indexOf('keysVolume')]
  return { channel: GROOVE_DRUMS, velocity: Math.min(1, velocity * (volume / DEFAULT_KNOBS[KNOBS.indexOf('keysVolume')])) }
}

const isTrackMuted = (state: Pick<State, 'soloTrackId'>, track: Track) =>
  state.soloTrackId ? track.id !== state.soloTrackId : track.muted

const REVERB_KNOB = KNOBS.indexOf('reverb')
const DELAY_KNOB = KNOBS.indexOf('delay')

/**
 * A channel's reverb and delay sends. On a plugin with a reverb or delay of its own the knob drives that instead, and
 * the app's send for it stays off so the effect is not doubled.
 */
function sendsOf(state: State, channelId: string, sound: string, reverb: number, delay: number): [number, number] {
  const mapped = isPluginSound(sound) ? state.pluginParams[channelId]?.knobs : undefined
  return [mapped?.[REVERB_KNOB] ? 0 : reverb * 0.9, mapped?.[DELAY_KNOB] ? 0 : delay * 0.7]
}

/**
 * The Groove part whose knobs the live engine has, as scheduled by Song mode where each part starts; null when
 * stopped. Part mode and a stopped song use the part being edited.
 */
let soundingPart: number | null = null
/** A part's mix starts moving this long before the part, so its first hit already plays at its own level. */
const MIX_LEAD = 0.05

const mixPartOf = (state: State): number =>
  state.playing && state.view === 'groove' && state.grooveMode === 'song' && soundingPart !== null && state.groove.parts[soundingPart]
    ? soundingPart
    : state.groove.part

/** A point of Groove playback for automation: the fractional step in its part, and the absolute sixteenth. */
interface PlayPoint {
  step: number
  absolute: number
}

/**
 * A lane being written by the hand in this pass (`trackId:knob`): playback leaves that knob to the hand until the pass
 * ends at `passEnd` (an absolute sixteenth), then plays the lane again. `at` is where the turn wrote last.
 */
const latches = new Map<string, { trackId: string; knob: number; part: number; passEnd: number; at: number }>()
/** Lanes the running recording wrote, thinned when it ends. */
const writtenLanes = new Map<string, { part: number; track: string; knob: number }>()

const latchedAt = (trackId: string, knob: number, part: number, absolute: number) => {
  const latch = latches.get(`${trackId}:${knob}`)
  return Boolean(latch && latch.part === part && absolute < latch.passEnd)
}

/**
 * A Groove track's knobs in a part: its own there, and at a point of playback, its lanes there, with the hand's value
 * on a lane being written.
 */
function grooveKnobsAt(state: State, index: number, part: number, at?: PlayPoint): number[] {
  const track = state.groove.tracks[index]
  const base = grooveKnobs(state.groove, track, part)
  if (!at) return base
  const knobs = [...automatedKnobs(state.groove, index, part, at.step, base)]
  for (const knob of knobs.keys()) {
    if (latchedAt(track.id, knob, part, at.absolute)) knobs[knob] = state.grooveLive[`${track.id}:${knob}`] ?? knobs[knob]
  }
  return knobs
}

/**
 * Sets one Groove channel from its track's knobs: volume and sends at `time` on the audio clock, and the shape, which
 * a note reads when it is scheduled, now. `only` limits it to some of them, for a lane moving one knob.
 */
function applyGrooveTrackMix(target: Engine, state: State, track: GrooveTrack, knobs: number[], time?: number, only = { volume: true, sends: true, shape: true }) {
  const [tone, resonance, attack, release, reverb, delay, volume] = knobs
  const channel = grooveChannel(track)
  if (only.volume) target.setVolume(channel, track.kind === 'drums' ? volume * DRUM_LEVEL : volume, time)
  if (only.sends) target.setSends(channel, ...sendsOf(state, channel, track.sound, reverb, delay), time)
  if (only.shape) target.setShape(channel, { tone, resonance, attack, release })
}

/**
 * Sets every Groove channel to its track's knobs in one part, with its lanes at `at` when playing. Volume and sends
 * move at `time` on the audio clock; the shape is read when a note is scheduled, so it changes now, before that part's
 * notes are.
 */
function applyGrooveMix(target: Engine, state: State, part: number, time?: number, at?: PlayPoint) {
  state.groove.tracks.forEach((track, index) => applyGrooveTrackMix(target, state, track, grooveKnobsAt(state, index, part, at), time))
}

const VOLUME_KNOB = KNOBS.indexOf('keysVolume')

/**
 * Plays a window's lane samples (sorted by time) as their time comes: `until(at)` sets the ones up to `at`, so a part's
 * mix, then the lanes, then each note land in that order. One change per track and time, skipping a knob the hand is
 * writing.
 */
function sampleRunner(target: Engine, state: State, samples: AutomationSample[], timeOf: (sixteenth: number) => number) {
  let next = 0
  return (until: number) => {
    while (next < samples.length && samples[next].at <= until) {
      const { track: index, part, at, step } = samples[next]
      const track = state.groove.tracks[index]
      const moved = new Set<number>()
      for (; next < samples.length && samples[next].track === index && samples[next].at === at; next++) {
        if (!latchedAt(track.id, samples[next].knob, part, at)) moved.add(samples[next].knob)
      }
      if (moved.size === 0) continue
      const sends = MIX_KNOBS.some((knob) => knob !== VOLUME_KNOB && moved.has(knob))
      applyGrooveTrackMix(target, state, track, grooveKnobsAt(state, index, part, { step, absolute: at }), timeOf(at), { volume: moved.has(VOLUME_KNOB), sends, shape: false })
    }
  }
}

/**
 * Sets a note's shape from its track's lanes right before it is played: a note reads the shape when it is scheduled.
 * Tracks with no lane on a shape knob in that part keep the part's, set where the mix last moved.
 */
function shapeEvent(target: Engine, state: State, event: GrooveEvent, mode: State['grooveMode']) {
  const index = state.groove.tracks.indexOf(event.track)
  const shaped = automatedKnobsOf(state.groove, index, event.part).some((knob) => !MIX_KNOBS.includes(knob))
  if (!shaped) return
  const at = automationPosition(state.groove, event.step, mode)
  const knobs = grooveKnobsAt(state, index, event.part, { step: at.step + (event.at - event.step), absolute: event.at })
  applyGrooveTrackMix(target, state, event.track, knobs, undefined, { volume: false, sends: false, shape: true })
}

function applyMix(target: Engine, state: State, part = mixPartOf(state)) {
  for (const track of state.tracks) {
    const muted = isTrackMuted(state, track)
    if (track.kind === 'drums') {
      // The pads take their reverb from the kit; only their volume has a knob.
      target.setVolume(track.id, muted ? 0 : track.volume * state.knobs[PADS_VOLUME_KNOB] * 1.25)
      target.setSends(track.id, kitById(track.sound).reverb * 0.35, 0)
      continue
    }
    const [tone, resonance, attack, release, reverb, delay, volume] = layerKnobs(state, track)
    target.setVolume(track.id, muted ? 0 : track.volume * volume * 1.25)
    target.setSends(track.id, ...sendsOf(state, track.id, track.sound, reverb, delay))
    target.setShape(track.id, { tone, resonance, attack, release })
  }
  // Every Groove track, drums included, has a channel and knobs of its own, so its knobs never touch the loop's layers.
  // A plugin kit plays on one shared channel at the kit's level; each drum track's volume scales its hits instead.
  target.setVolume(GROOVE_DRUMS, DEFAULT_KNOBS[KNOBS.indexOf('keysVolume')] * DRUM_LEVEL)
  target.setSends(GROOVE_DRUMS, kitById(state.groove.kit).reverb * 0.35, 0)
  applyGrooveMix(target, state, part, undefined, livePoint(state, part))
  target.setTempo(state.bpm)
}

/**
 * Where Groove is playing, for a mix set now: lanes apply from there. Stopped, counting in or in another view, the
 * part's own knobs. Song mode may already have moved the mix to the next part, ahead of the playhead: that part's start.
 */
function livePoint(state: State, part: number): PlayPoint | undefined {
  if (!state.playing || state.view !== 'groove' || !ctx) return undefined
  const absolute = beatAt(audioTime()) * 4
  if (absolute < 0) return undefined
  const at = automationPosition(state.groove, absolute, state.grooveMode)
  return { step: at.part === part ? at.step : 0, absolute }
}

const hasAutomation = (groove: Groove) => groove.parts.some((part) => part.automation)

/**
 * Set when playback starts (from the top, a followed Continue or Song Position) or Groove is shown again while playing:
 * the scheduler then sets the mix from the lanes where its next window starts, since it only sends a lane's value
 * where it moves or a pass starts.
 */
let laneResync = false

/**
 * Queues again what `cancelMix` dropped on Groove channels (only `ids`' when given) while Groove plays: the mix at the
 * playhead now, then the parts' mixes and the lanes' values up to where the scheduler has reached. Without it a lane
 * that holds or moves later would stay where the cancel left it.
 */
function requeueGrooveMix(ids?: ReadonlySet<string>) {
  const state = get()
  if (!engine || !state.playing || state.view !== 'groove') return
  const now = audioTime()
  const from = beatAt(now) * 4
  const to = transport.scheduledBeat * 4
  if (from < 0) return
  const { groove, grooveMode: mode } = state
  const picked = (index: number) => !ids || ids.has(groove.tracks[index].id)
  const mixAt = (part: number, time: number, at: PlayPoint) =>
    groove.tracks.forEach((track, index) => picked(index) && applyGrooveTrackMix(engine!, state, track, grooveKnobsAt(state, index, part, at), time))
  const here = automationPosition(groove, from, mode)
  mixAt(here.part, now, { step: here.step, absolute: from })
  if (to <= from) return
  for (const change of mode === 'song' ? partChanges(groove, from, to, 'song') : []) {
    if (change.step > from) mixAt(change.part, Math.max(now, timeAt(change.step / 4) - MIX_LEAD), { step: 0, absolute: change.step })
  }
  const samples = automationSamples(groove, from, to, mode, MIX_LEAD / (secondsPerBeat() / 4)).filter((sample) => picked(sample.track))
  sampleRunner(engine, state, samples, (at) => Math.max(now, timeAt(at / 4)))(Infinity)
}

/** Drops the Groove mix changes queued ahead (a part's, the lanes'), then sets the mix for now. */
function resetGrooveMix() {
  for (const track of get().groove.tracks) engine?.cancelMix(grooveChannel(track))
  refreshMix()
}

export function refreshMix() {
  if (engine) applyMix(engine, get())
}

/** Which channels have their Reverb or Delay knob on a plugin parameter: when that changes, so do their sends. */
const sendMapping = (state: State) =>
  Object.entries(state.pluginParams)
    .map(([channelId, plugin]) => `${channelId}:${plugin.knobs[REVERB_KNOB] ? 'r' : ''}${plugin.knobs[DELAY_KNOB] ? 'd' : ''}`)
    .join(' ')

export function toggleSolo(trackId: string) {
  set((state) => ({ soloTrackId: state.soloTrackId === trackId ? null : trackId }))
  refreshMix()
}

let toastTimer: ReturnType<typeof setTimeout> | undefined
let toastSeq = 0
function showToast(key: 'trackCleared' | 'loopCleared' | 'freshStarted' | 'grooveFreshStarted', undo = true) {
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
    if (kind === 'pad') flashPadLight(id)
    for (const element of document.querySelectorAll(`[data-${kind}="${id}"]`)) {
      element.classList.add('lit')
      setTimeout(() => element.classList.remove('lit'), Math.max(70, seconds * 1000))
    }
  }, delay)
}

/** In step edit the pads are steps, so a white light walks over the step being played, while the loop is in the shown bar. */
function runStepPlayhead(bar: number, from: number, until: number, length: number) {
  for (let sixteenth = Math.ceil(Math.max(0, from) * 4 - 1e-9); sixteenth < until * 4; sixteenth++) {
    const step = sixteenth - Math.floor(sixteenth / (length * 4)) * length * 4 - bar * STEPS_PER_BAR
    if (step >= 0 && step < STEPS_PER_BAR) flash('pad', step, timeAt(sixteenth / 4), 0.09)
  }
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

/** How far ahead of now the transport starts, so the first notes are scheduled before they are due. */
const START_LEAD = 0.08

/** `fromBeat` is where it starts: a followed clock's Continue picks up from its song position. */
export function play(countIn = false, fromBeat = 0) {
  audio()
  const leadBeats = countIn ? 4 : 0
  transport.t0 = audioTime() + START_LEAD + (leadBeats - fromBeat) * secondsPerBeat()
  transport.scheduledBeat = fromBeat - leadBeats
  // Played from the app, the transport runs on its own; a followed Start or Continue sets the pulse count after this.
  followPulse = null
  arpRun = repeatRun = null
  laneResync = true
  set({ playing: true, countingIn: countIn })
  sendRealtime(0xfa)
}

export function stop() {
  const before = get()
  // Lanes leave their last value on the Groove channels even after Groove stopped being shown.
  const grooveMix = soundingPart !== null || (before.playing && before.view === 'groove') || hasAutomation(before.groove)
  finishTake()
  endAutomationTake()
  set({ playing: false, recording: false, countingIn: false })
  arpRun = repeatRun = null
  // Stopped from the app, a later Continue from the followed clock starts from the top, not from a stale position.
  followCue = 0
  followPulse = null
  soundingPart = null
  // A part's mix or a lane's values scheduled ahead would land after Stop and leave the engine there, so Stop puts
  // back the edited part's own knobs, in Part mode too.
  if (grooveMix) resetGrooveMix()
  engine?.allNotesOff()
  releaseSent(() => true)
  sendRealtime(0xfc)
}

export const togglePlay = () => (get().playing ? stop() : play())

/** The view the running recording started in: Groove writes its pattern, every other view the loop. */
let recordingView: View = 'play'

/** Ends a recording the way the view it started in ends it: the loop closes its take, Groove only stops writing. */
function endRecording() {
  if (recordingView !== 'groove') finishTake()
  else endAutomationTake()
  set({ recording: false })
}

/** Ends what a recording wrote into lanes: the hand lets go of them and they are thinned. Part of the take's undo step. */
function endAutomationTake() {
  latches.clear()
  const lanes = [...writtenLanes.values()]
  writtenLanes.clear()
  const state = get()
  if (lanes.length) set({ groove: thinAutomation(state.groove, lanes) })
  if (Object.keys(state.grooveLive).length) set({ grooveLive: {} })
}

/** The red button: from stopped it counts one bar in, while playing it punches in or out. */
export function toggleRecord() {
  const state = get()
  if (state.recording) return endRecording()
  recordingView = state.view
  if (state.view === 'groove') {
    // Groove records into its pattern, which keeps its length: no first take, no count-in when already playing.
    pushUndo()
    set({ recording: true })
    if (!state.playing) play(true)
    signal('record')
    return
  }
  pushUndo()
  takeOffsets = []
  takes.clear()
  if (state.tracks.every((track) => track.notes.length === 0)) {
    // The first take sets the loop length, so it starts from bar 1 with a count-in.
    barsBeforeTake = state.bars
    set({ recording: true, openTake: true, bars: firstTakeBars(0, []) })
    play(true)
  } else {
    set({ recording: true })
    if (!state.playing) play(true)
  }
  signal('record')
}

// Tabs change with a plain `set({ view })` from many places, and the scheduler follows the view. A recording left
// running in another view would keep a loop take open while Groove plays, or let Groove's record write into the loop,
// so changing tab ends it as Record would in the view it started in. Deferred so every listener sees the tab change first.
useStore.subscribe((state, previous) => {
  if (state.view === previous.view || !state.recording) return
  queueMicrotask(() => {
    const now = get()
    if (now.recording && now.view !== recordingView) endRecording()
  })
})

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
  // During the first take the length is whatever gets played.
  if (state.openTake) return
  pushUndo()
  set({
    bars,
    tracks: state.tracks.map((track) => ({ ...track, notes: resizeNotes(track.notes, state.bars * 4, bars * 4) })),
  })
}

// ---------- undo ----------

/**
 * Everything a loop is: its layers (which ones, in order, with their notes, sound, mute and knobs), plus length, tempo,
 * key and scale. Each layer's volume slider is not an edit to undo: a layer still there keeps its current one.
 */
interface Snapshot {
  bars: number
  bpm: number
  key: number
  scale: ScaleId
  tracks: Track[]
  groove: Groove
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
    tracks: state.tracks,
    groove: state.groove,
  }
}
function restore(snap: Snapshot) {
  // Lane values queued ahead from the song being replaced would land after it.
  const before = get()
  if (before.playing && before.view === 'groove') for (const track of before.groove.tracks) engine?.cancelMix(grooveChannel(track))
  // The lanes the hand was writing may be gone: it lets go of them.
  latches.clear()
  writtenLanes.clear()
  set((state) => ({
    grooveLive: {},
    bars: snap.bars,
    key: snap.key,
    scale: snap.scale,
    ...withLayers(state, snap.tracks.map((track) => ({ ...track, volume: state.tracks.find((t) => t.id === track.id)?.volume ?? track.volume }))),
    groove: snap.groove,
    // Undoing an opened song can bring back a shorter part than the page shown, or another part: the picked step goes.
    ...grooveCursor(snap.groove, state.grooveTrack, state.groovePage),
    grooveStep: null,
  }))
  if (snap.bpm !== get().bpm) setBpm(snap.bpm)
  refreshMix()
  requeueGrooveMix()
}
/** A new set of loop layers, with the armed layer and solo moved off any layer that is gone. */
function withLayers(state: State, tracks: Track[]): Pick<State, 'tracks' | 'armed' | 'soloTrackId'> {
  const has = (id: string | null, kind?: TrackKind) => tracks.some((track) => track.id === id && (!kind || track.kind === kind))
  return {
    tracks,
    armed: has(state.armed, 'keys') ? state.armed : tracks.find((track) => track.kind === 'keys')!.id,
    soloTrackId: has(state.soloTrackId) ? state.soloTrackId : null,
  }
}

/**
 * A new empty layer after the others, armed: keys start on the E-Piano with its recommended knobs, pads on the 808 kit.
 * One undo step; nothing happens at the limit.
 */
export function addLoopLayer(kind: TrackKind) {
  const state = get()
  const tracks = addLayer(state.tracks, kind, kind === 'drums' ? '808' : 'epiano')
  if (tracks === state.tracks) return
  pushUndo()
  const added = tracks.find((track) => !state.tracks.includes(track))!
  const track = added.kind === 'keys' ? withSound(added, added.sound, state.knobs) : added
  set({ tracks: tracks.map((t) => (t === added ? track : t)), ...(kind === 'drums' ? { armedPads: track.id } : { armed: track.id }) })
  refreshMix()
}

/** Removes a layer and its notes, as one undo step. The last pad layer and the last keys layer stay. */
export function removeLoopLayer(id: string) {
  const state = get()
  const tracks = removeLayer(state.tracks, id)
  if (tracks === state.tracks) return
  pushUndo()
  set(withLayers(state, tracks))
  refreshMix()
}

/** Makes a pad layer the one the pads play and record on. */
export function armPads(id: string) {
  const state = get()
  const track = state.tracks.find((t) => t.id === id && t.kind === 'drums')
  if (track) set({ armedPads: id, lcd: { big: kitName(track.sound, state), sub: 'Pads' } })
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

/** Edit mode: copies the selected notes right after themselves. Returns the copies' indices, to select them. */
export function duplicateSelection(trackId: string, indices: ReadonlySet<number>): Set<number> {
  const state = get()
  const track = state.tracks.find((t) => t.id === trackId)
  if (!track || indices.size === 0) return new Set()
  pushUndo()
  const { notes, added } = duplicateNotes(track.notes, indices, loopBeats(state))
  updateTrack(trackId, { notes })
  return new Set(added)
}

/** Edit mode: makes the selected notes longer (factor above 1) or shorter, from the first of them. */
export function stretchSelection(trackId: string, indices: ReadonlySet<number>, factor: number) {
  const state = get()
  const track = state.tracks.find((t) => t.id === trackId)
  if (!track || indices.size === 0) return
  pushUndo()
  updateTrack(trackId, { notes: stretchNotes(track.notes, indices, factor, loopBeats(state)) })
}

/** Plays one loop note on its own, so a note can be identified by ear while editing. */
export function previewNote(track: Track, note: LoopNote) {
  if (track.kind === 'drums') drumOn(track.id, track.id, track.sound, note.note, note.velocity, note.velocity, audioTime())
  else playOn(track.id, track.sound, note.note, note.velocity, audioTime(), Math.min(0.6, note.duration * secondsPerBeat()))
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
  const tracks = get().tracks
  const drums = tracks.find((track) => track.kind === 'drums')!
  const layers = tracks.filter((track) => track.kind === 'keys')
  const parts = [built.chords, built.bass, built.lead]
  // The starter loop goes on the first pad layer and the first three keys layers; any other layer keeps its sound, emptied.
  const filled = (track: Track): Track => {
    if (track === drums) return { ...track, sound: spec.kit, muted: false, notes: built.drums }
    const i = layers.indexOf(track)
    if (i >= 0 && i < parts.length && spec.sounds[i]) return { ...withSound(track, spec.sounds[i], get().knobs), muted: false, notes: parts[i] }
    return { ...track, muted: false, notes: [] }
  }
  set({
    bars: PRESET_BARS,
    key: spec.key,
    scale: spec.scale,
    armed: layers[0].id,
    armedPads: drums.id,
    soloTrackId: null,
    presetId: spec.id,
    tracks: tracks.map(filled),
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
    tracks: defaultTracks(), armed: 'keys1', armedPads: 'drums', soloTrackId: null, presetId: null, bars: 2, key: 0, scale: 'Maj',
    lastTakeOffsetMs: null, editing: false, lcd: { big: '', sub: '' },
  })
  setBpm(96)
  refreshMix()
  showToast('freshStarted', true)
  signal('fresh')
}

/**
 * Back to an empty Groove song with the default tracks, sounds and tempo. The loop is left alone, and what was there
 * stays one undo away.
 */
export function startFreshGroove() {
  stop()
  pushUndo()
  const groove = defaultGroove()
  set({ groove, ...grooveCursor(groove, 0, 0), grooveStep: null, grooveSoloId: null, grooveMode: 'part', lcd: { big: '', sub: '' } })
  setBpm(96)
  refreshMix()
  showToast('grooveFreshStarted', true)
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
/**
 * Easy mode's record of the take per track: the notes before it, every hit as played,
 * and the notes it last wrote. If anything else changed the track since, the pass is skipped.
 */
interface Take {
  base: LoopNote[]
  hits: TakeHit[]
  last: LoopNote[]
}
const takes = new Map<string, Take>()

/** Where a loop note played now lands, or null when it is not recorded. A Groove recording never writes the loop. */
function recordable(time: number): number | null {
  const state = get()
  if (!state.recording || !state.playing || recordingView === 'groove') return null
  const beat = beatAt(time)
  // A hit slightly ahead of the first downbeat still belongs to it.
  return beat < -0.4 ? null : beat
}

function addNote(trackId: string, rawBeat: number, duration: number, note: number, velocity: number) {
  // During the first take `bars` follows the playhead once a tick. A note played in a new bar before that tick
  // would be saved past the loop and wrapped when the session loads, so the bar it was played in counts at once.
  const before = get()
  if (before.openTake && rawBeat >= before.bars * 4) set({ bars: Math.min(MAX_BARS, Math.floor(rawBeat / 4) + 1) })
  const state = get()
  const length = loopBeats(state)
  const grid = state.timingAssist && !GRIDS[state.quantize] ? ASSIST_GRID : GRIDS[state.quantize]
  const sixteenth = Math.round(rawBeat * 4) / 4
  takeOffsets.push(Math.abs(rawBeat - sixteenth) * secondsPerBeat() * 1000)
  const track = state.tracks.find((t) => t.id === trackId)
  if (!track) return
  const played: LoopNote = { start: quantizeBeat(rawBeat, grid, length), duration: Math.min(duration, length), note, velocity }
  const notes = state.timingAssist
    ? placeNote(track.notes, { ...played, start: magneticBeat(rawBeat, grid) }, grid, length, track.kind === 'drums')
    : [...track.notes, played]
  const added = notes[notes.length - 1]
  if (added !== track.notes[track.notes.length - 1]) skipUntil.set(added, rawBeat + Math.max(grid, 0.25) + 0.05)
  if (state.timingAssist) {
    const take = takes.get(trackId) ?? { base: track.notes, hits: [], last: track.notes }
    take.hits.push({ start: rawBeat, duration: played.duration, note, velocity })
    take.last = notes
    takes.set(trackId, take)
  } else {
    takes.delete(trackId)
  }
  updateTrack(trackId, { notes })
}

/** With easy mode on, the finished take is fixed as a whole: drift, beat and bar pattern. */
function assistFinishedTake() {
  const state = get()
  if (state.timingAssist) {
    const length = loopBeats(state)
    const grid = GRIDS[state.quantize] || ASSIST_GRID
    for (const [trackId, take] of takes) {
      const track = state.tracks.find((t) => t.id === trackId)
      if (!track || track.notes !== take.last) continue
      updateTrack(trackId, { notes: assistTake(take.base, take.hits, grid, length, track.kind === 'drums') })
    }
  }
  takes.clear()
}

let barsBeforeTake = 2

/** Ends the first take: the bars it reached become the loop, or nothing changes if it is empty. */
function closeOpenTake(stopBeat: number) {
  const starts = get().tracks.flatMap((track) => track.notes.map((n) => n.start))
  set({ openTake: false, bars: starts.length ? firstTakeBars(stopBeat, starts) : barsBeforeTake })
}

/** Fits every note into the loop length, for notes recorded while the first take did not wrap. */
function wrapToLoop() {
  const length = loopBeats(get())
  set((state) => ({
    tracks: state.tracks.map((track) =>
      track.notes.every((n) => n.start < length && n.duration <= length)
        ? track
        : { ...track, notes: track.notes.map((n) => ({ ...n, start: quantizeBeat(n.start, 0, length), duration: Math.min(n.duration, length) })) }),
  }))
}

function finishTake() {
  const beat = beatAt(audioTime())
  for (const [note, held] of pending) addNote(held.trackId, held.rawBeat, Math.max(0.1, beat - held.rawBeat), note, held.velocity)
  pending.clear()
  const wasOpen = get().openTake
  if (wasOpen) closeOpenTake(beat)
  assistFinishedTake()
  if (wasOpen) wrapToLoop()
  if (takeOffsets.length >= 4) {
    set({ lastTakeOffsetMs: takeOffsets.reduce((sum, o) => sum + o, 0) / takeOffsets.length })
  }
  takeOffsets = []
}

// ---------- scheduler ----------

// Rides out most render or garbage-collection stalls; longer would make Stop and tempo changes lag.
const LOOKAHEAD = 0.2
/** How late a drum hit may still be played: a few tens of ms still feels on the beat. */
const DRUM_GRACE = 0.06
interface StepRun {
  origin: number
  index: number
}
let arpRun: StepRun | null = null
let arpRunBeats = 0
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
      if (state.metronome || beat < 0) {
        engine.click(timeAt(beat), ((beat % 4) + 4) % 4 === 0)
        if (state.metronomeMidi) metronomeOut(state, beat)
      }
      blinkBeat(Math.max(0, (timeAt(beat) - audioTime()) * 1000))
    }
    if (state.countingIn && beatAt(now) >= 0) set({ countingIn: false })
    if (state.view === 'groove') scheduleGroove(state, from, until, now)
    else scheduleLoop(state, from, until, now)
    transport.scheduledBeat = until
  }

  runArp(state, horizon)
  runStutter(state, horizon)
  runRepeat(state, horizon)
  runClock(state, now, horizon)
  runMidiOut(state, now, horizon)
}

/** Plays the loop's notes in [from, until) beats. */
function scheduleLoop(state: State, from: number, until: number, now: number) {
  if (state.openTake) growOpenTake(state, beatAt(now))
  const length = loopBeats(state)
  const stepEdit = padPlayOf(state) === 'steps'
  if (stepEdit) runStepPlayhead(stepBarOf(state), from, until, length)
  for (const track of state.tracks) {
    if (isTrackMuted(state, track)) continue
    for (const note of notesInWindow(track.notes, Math.max(0, from), until, length)) {
      if ((skipUntil.get(note.source) ?? -Infinity) > note.at) continue
      if (track.kind === 'drums') {
        // A hit can only be a little late before it lands off the beat; past that it is dropped.
        const hit = catchUp(timeAt(note.at), DRUM_GRACE, now)
        if (!hit) continue
        drumOn(track.id, track.id, track.sound, note.note, note.velocity, note.velocity, hit.time, true)
        if (!stepEdit) flash('pad', note.note, hit.time, 0.09)
      } else {
        const left = catchUp(timeAt(note.at), note.duration * secondsPerBeat(), now)
        if (!left) continue
        playOn(track.id, track.sound, note.note, note.velocity, left.time, left.seconds, true)
        if (track.id === state.armed) flash('key', note.note, left.time, left.seconds)
      }
    }
  }
}

/** Plays the Groove song's sixteenths in [from, until) beats, and walks a light over the steps the pads show. */
function scheduleGroove(state: State, from: number, until: number, now: number) {
  const groove = state.groove
  const stepSeconds = secondsPerBeat() / 4
  // Both edges round the same way, so a sixteenth on the edge between two windows is scheduled once.
  const first = Math.ceil(Math.max(0, from) * 4 - 1e-9)
  const last = Math.ceil(until * 4 - 1e-9)
  for (let step = first; step < last; step++) {
    // The pads show the picked track, so the light walks its own steps.
    const at = positionAt(groove, step, state.grooveMode, state.grooveTrack)
    if (at.part === groove.part && Math.floor(at.step / PAGE_STEPS) === state.groovePage) flash('pad', at.step % PAGE_STEPS, timeAt(step / 4), 0.09)
  }
  // Song mode moves the mix to each part's knobs where that part starts, before its notes are scheduled.
  // Part mode plays the edited part's mix (`mixPartOf`); coming back to Song finds the part under the playhead again.
  if (state.grooveMode === 'part') soundingPart = null
  const changes = state.grooveMode === 'song' ? partChanges(groove, first, last, 'song') : []
  // Checked every tick, not only after Stop: a switch from Part mode or an edit of the arrangement under the playhead
  // can leave the engine on another part's mix.
  if (state.grooveMode === 'song' && first < last && changes[0]?.step !== first) {
    const part = positionAt(groove, first, 'song').part
    if (part !== soundingPart) changes.unshift({ step: first, part })
  }
  const moveMix = (until: number) => {
    while (changes.length && changes[0].step <= until) {
      const change = changes.shift()!
      soundingPart = change.part
      // A part's start, or where the song was taken back mid-part.
      const step = automationPosition(groove, change.step, 'song').step
      applyGrooveMix(engine!, state, change.part, Math.max(now, timeAt(change.step / 4) - MIX_LEAD), { step, absolute: change.step })
    }
  }
  // After a start the mix takes the lanes' values where this window starts, before anything later in it.
  const start = Math.max(0, from) * 4
  if (laneResync && until * 4 > start) {
    laneResync = false
    if (hasAutomation(groove)) {
      const here = automationPosition(groove, start, state.grooveMode)
      if (state.grooveMode === 'song') soundingPart = here.part
      // At a pass start the lanes send every value anyway.
      if (here.step !== 0) applyGrooveMix(engine!, state, here.part, Math.max(now, timeAt(start / 4)), { step: here.step, absolute: start })
    }
  }
  // The lanes' values on the grid, after a part's mix and before the notes that follow them.
  const lanes = sampleRunner(engine!, state, automationSamples(groove, start, until * 4, state.grooveMode, MIX_LEAD / stepSeconds), (at) => Math.max(now, timeAt(at / 4)))
  // A note just recorded live is already sounding: none of its step's events play this pass.
  for (const event of withoutRecorded(grooveEvents(groove, first, last, state.grooveMode, state.grooveSoloId), grooveSkip)) {
    moveMix(event.step)
    lanes(event.at)
    shapeEvent(engine!, state, event, state.grooveMode)
    // `at` carries a ratchet's later hits within the step.
    const time = timeAt(event.at / 4)
    const point = { step: automationPosition(groove, event.step, state.grooveMode).step + (event.at - event.step), absolute: event.at }
    if (event.track.kind === 'drums') {
      const hit = catchUp(time, DRUM_GRACE, now)
      const to = grooveDrumHit(state, event.track, event.notes[0], event.velocity, event.part, point)
      if (hit) drumOn(grooveChannel(event.track), to.channel, groove.kit, event.notes[0], to.velocity, event.velocity, hit.time, true)
      continue
    }
    const left = catchUp(time, event.gate * stepSeconds * 0.9, now)
    if (!left) continue
    const shown = event.track === groove.tracks[state.grooveTrack]
    for (const note of event.notes) {
      playOn(grooveChannel(event.track), event.track.sound, note, event.velocity, left.time, left.seconds, true)
      if (shown) flash('key', note, left.time, left.seconds)
    }
  }
  moveMix(Infinity)
  lanes(Infinity)
}

/** The timeline grows with the first take, a bar at a time, and the take ends at the longest loop. */
function growOpenTake(state: State, beat: number) {
  if (beat >= MAX_BARS * 4) {
    toggleRecord()
    return
  }
  const bars = Math.max(firstTakeBars(0, []), Math.floor(beat / 4) + 1)
  if (bars !== state.bars) set({ bars })
}

function runArp(state: State, horizon: number) {
  if (!state.arpOn || arpHeld.length === 0) {
    if (arpRun) arpeggiator.reset()
    arpRun = null
    return
  }
  const track = armedTrack(state)
  const division = wheelOf(track) === 'density' ? densityDivision(state.arp.division, wheelNow(state)) : state.arp.division
  const stepBeats = divisionBeats(division)
  // A new division starts a new run on the grid, so the steps stay on the beat.
  if (arpRun && arpRunBeats !== stepBeats) arpRun = null
  arpRunBeats = stepBeats
  arpRun ??= startRun(stepBeats)
  const stepSeconds = stepBeats * secondsPerBeat()
  for (;;) {
    const time = arpRun.origin + stepStart(arpRun.index, stepBeats, state.arp.swing) * secondsPerBeat()
    if (time >= horizon) break
    const event = arpeggiator.next(arpHeld, state.arp, arpRun.index, { key: state.key, scale: state.scale })
    arpRun.index++
    if (!event) continue
    const hits = event.ratchet ? [0, stepSeconds / 2] : [0]
    const seconds = (event.ratchet ? stepSeconds / 2 : stepSeconds) * event.gate
    for (const offset of hits) {
      for (const note of event.notes) {
        const velocity = Math.min(1, 0.7 * event.velocityScale)
        playOn(track.id, track.sound, note, velocity, time + offset, seconds)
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
    // Pressure on each held pad, when the device sends it, sets how hard that pad's repeats hit.
    for (const [index, velocity] of heldPads) soundPad(index, repeatVelocity(padPressures.get(index), velocity), time)
  }
}

// ---------- MIDI clock out ----------

/** Every connected output. The clock picks its ports from them by role (`clockPorts`). */
let outputs: OutputLike[] = []
const midiTimestamp = (time: number) => performance.now() + (time - audioTime()) * 1000

/** A port that went away while the app was sending is dropped, so the scheduler never stops on it. */
function sendTo(ports: readonly OutputLike[], data: number[], timestamp?: number) {
  for (const port of ports) {
    try {
      port.send(data, timestamp)
    } catch {
      outputs = outputs.filter((output) => output !== port)
    }
  }
}

/** While it follows a clock coming in, the app sends none: it would go back to the device it came from. */
const sendsClock = (state: State) => state.clockOut && state.clockSource === 'internal'
const clockOutputs = (state: State) => clockPorts(outputs, state.clockOutTo)

function sendRealtime(status: number) {
  const state = get()
  if (sendsClock(state)) sendTo(clockOutputs(state), [status])
}

/** 24 pulses per beat so the MPK's arpeggiator and Note Repeat (Clock: Ext) follow the app's tempo. */
function runClock(state: State, now: number, horizon: number) {
  const ports = sendsClock(state) ? clockOutputs(state) : []
  if (ports.length === 0) return
  const pulse = secondsPerBeat() / 24
  if (transport.clockNext < now) transport.clockNext = now
  while (transport.clockNext < horizon) {
    sendTo(ports, [0xf8], midiTimestamp(transport.clockNext))
    transport.clockNext += pulse
  }
}

/** The metronome as MIDI notes to the clock outputs, on the same audio-clock time as the click. */
function metronomeOut(state: State, beat: number) {
  const ports = clockOutputs(state)
  if (ports.length === 0) return
  const time = timeAt(beat)
  const { on, off } = metronomeMessages(beat)
  sendTo(ports, on, midiTimestamp(time))
  sendTo(ports, off, midiTimestamp(time + 0.05))
}

// ---------- MIDI out per layer ----------

/**
 * A note sent to a layer's external output. Its note off is sent from the scheduler once it is within the lookahead
 * (`runMidiOut`), never stamped far ahead: the MIDI helper caps a delay at 2 s, and nothing sent can be taken back.
 * `off` is Infinity while a live key holds it.
 */
interface SentNote {
  /** The layer's channel id: a loop layer's id, or `groove:<track id>`. */
  route: string
  out: MidiOut
  note: number
  on: number
  off: number
  /** Played by the loop or the Groove pattern: muting the layer ends it. Live notes play on muted layers too. */
  scheduled: boolean
}
let sentNotes: SentNote[] = []
/**
 * Seconds kept between a note on and its off, and between an off and the next on of its pitch. Wider than the audio
 * clock's step (128 frames, about 3 ms) and the helper's whole-millisecond delays, so neither can swap the two.
 */
const OFF_GAP = 0.01

/** A layer's MIDI out and whether the layer is silent now (mute or solo), by its channel id; null without one. */
function midiOutOf(state: State, route: string): { out: MidiOut; silent: boolean } | null {
  if (route.startsWith('groove:')) {
    const track = state.groove.tracks.find((t) => grooveChannel(t) === route)
    return track?.midiOut ? { out: track.midiOut, silent: grooveTrackSilent(track, grooveSolo(state.groove, state.grooveSoloId)) } : null
  }
  const track = state.tracks.find((t) => t.id === route)
  return track?.midiOut ? { out: track.midiOut, silent: isTrackMuted(state, track) } : null
}

/**
 * Ends sent notes, each stamped just after its own note on: an on already sent ahead cannot be recalled, and an off
 * that reached the receiver before it would leave the note hanging.
 */
function releaseSent(which: (sent: SentNote) => boolean, at = audioTime()) {
  const ending = sentNotes.filter(which)
  if (ending.length === 0) return
  sentNotes = sentNotes.filter((sent) => !which(sent))
  for (const sent of ending) sendOff(sent, Math.max(at, sent.on + OFF_GAP))
}

function sendOff(sent: SentNote, time: number) {
  const port = findOutPort(outputs, sent.out.port)
  if (port) sendTo([port], noteOffBytes(sent.out.channel, sent.note), midiTimestamp(time))
}

/** Sends a note on to the layer's output; a port that is not connected is skipped. `seconds` null: held until `stopOn`. */
function sendOn(route: string, out: MidiOut, note: number, velocity: number, time: number, seconds: number | null, scheduled: boolean) {
  const port = findOutPort(outputs, out.port)
  if (!port) return
  const off = seconds === null ? Infinity : time + Math.max(seconds, OFF_GAP)
  const samePitch = (sent: SentNote) => sameMidiOut(sent.out, out) && sent.note === note
  // Two notes of a pitch on one channel too close together to end the first between them (two layers doubling it, a
  // retrigger within 20 ms): one note, held for the longer of the two.
  const doubled = sentNotes.find((sent) => samePitch(sent) && Math.abs(sent.on - time) < 2 * OFF_GAP)
  if (doubled) {
    doubled.off = Math.max(doubled.off, off)
    return
  }
  // The same pitch still sounding on that channel, or ending right where this one starts, ends first: its off sent
  // after the new on would cut the new note.
  releaseSent((sent) => samePitch(sent) && sent.off > time - OFF_GAP, time - OFF_GAP)
  sendTo([port], noteOnBytes(out.channel, note, velocity), midiTimestamp(time))
  sentNotes.push({ route, out, note, on: time, off, scheduled })
}

/**
 * Every note a layer plays goes through these: the app sounds it unless the layer's MIDI out is `external`, and the
 * output gets it when the layer has one. `channel` is the engine channel and the layer's MIDI route.
 */
function playOn(channel: string, sound: string, note: number, velocity: number, time: number, seconds: number, scheduled = false) {
  // Started even when only MIDI plays: the scheduler, which sends the note offs, runs with the engine.
  const engine = audio()
  const out = midiOutOf(get(), channel)?.out
  if (soundsInApp(out)) engine.playNote(channel, sound, note, velocity, time, seconds)
  if (out) sendOn(channel, out, note, velocity, time, seconds, scheduled)
}

function startOn(channel: string, sound: string, note: number, velocity: number, at?: number) {
  const engine = audio()
  const out = midiOutOf(get(), channel)?.out
  if (soundsInApp(out)) engine.noteOn(channel, sound, note, velocity, at)
  if (out) sendOn(channel, out, note, velocity, at ?? audioTime(), null, false)
}

function stopOn(channel: string, note: number) {
  engine?.noteOff(channel, note)
  releaseSent((sent) => sent.route === channel && sent.note === note && sent.off === Infinity)
}

/**
 * A drum hit: `route` is the layer's channel id, `channel` the engine channel (a Groove plugin kit plays every drum
 * track on one). The output gets the pad's General MIDI note (36 + pad) at the hit's own velocity, not the level the
 * app mixes it at.
 */
function drumOn(route: string, channel: string, kit: string, pad: number, velocity: number, midiVelocity: number, time: number, scheduled = false) {
  const engine = audio()
  const out = midiOutOf(get(), route)?.out
  if (soundsInApp(out) && velocity > 0) engine.drum(channel, kit, pad, velocity, time)
  if (out) sendOn(route, out, drumNote(pad), midiVelocity, time, DRUM_GATE_SECONDS, scheduled)
}

/**
 * Sends the note offs that come due within the lookahead, and ends at once the notes of a layer that was muted, lost
 * or changed its output, or was removed. Notes on a port that went away are forgotten: there is nothing to send to.
 */
function runMidiOut(state: State, now: number, horizon: number) {
  if (sentNotes.length === 0) return
  sentNotes = sentNotes.filter((sent) => findOutPort(outputs, sent.out.port))
  releaseSent((sent) => {
    const target = midiOutOf(state, sent.route)
    return !target || !sameMidiOut(target.out, sent.out) || (sent.scheduled && target.silent)
  }, now)
  const due = sentNotes.filter((sent) => sent.off < horizon)
  if (due.length === 0) return
  sentNotes = sentNotes.filter((sent) => sent.off >= horizon)
  for (const sent of due) sendOff(sent, sent.off)
}

// ---------- playing: keys ----------

const heldKeys = new Map<string, { trackId: string; notes: number[] }>()
const recentKeys: PlayedNote[] = []
const recentPads: PlayedNote[] = []
const remember = (list: PlayedNote[], note: number, velocity: number) => {
  list.push({ note, velocity, time: performance.now() })
  if (list.length > 32) list.shift()
}

function startNote(trackId: string, sound: string, note: number, velocity: number, at?: number) {
  startOn(trackId, sound, note, velocity, at)
  const beat = recordable(audioTime())
  if (beat !== null) pending.set(note, { trackId, rawBeat: beat, velocity })
  set((s) => ({ activeKeys: [...s.activeKeys.filter((n) => n !== note), note] }))
}

function endNote(trackId: string, note: number) {
  stopOn(trackId, note)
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
  // and computer-keyboard playing needs them from the app, unless the user opts in. Key map follow is the app's own
  // whatever the device does: picking it hands the MPK's keys to the app.
  const follow = state.keyMap === 'follow'
  const processed = source === 'ui' || state.processMidi || follow
  let note = raw + state.transpose + (source === 'ui' ? state.octave * 12 : 0)
  let notes = [note]
  if (processed && (follow || state.scaleOn || state.chordOn)) {
    // A key map other than snap or follow belongs to Scale: with Scale off, a chord alone keeps the keys as played.
    const mapped = state.keyMap === 'follow' ? followKey(id, raw, source, state)
      : !state.scaleOn && state.keyMap !== 'snap' ? note
      : mapKey(note, state.key, state.scale, state.keyMap, state.nonScale)
    if (mapped === null) return
    note = mapped
    notes = state.chordOn
      ? chordFor(note, { type: state.chordType, key: state.key, scale: state.scale, inversion: shifted ? state.inversion || 1 : 0 })
      : [note]
  }
  if (state.view === 'groove') return grooveKeyDown(id, notes, velocity)
  hold(id, note, notes, velocity, processed, armedTrack(state))
}

/** Key map follow: the phrase so far, the keys held in it, and when the last of them went up (performance.now, ms). */
let followPhrase: FollowState = FOLLOW_OFF
const followHeld = new Set<string>()
let followUpAt = -Infinity
/** With every key up this long, the next key starts a new phrase. */
const FOLLOW_PHRASE_MS = 1000

/**
 * The note one key plays under key map follow. The key is read as the MPK's 25 keys (C3 is key 0 at octave 0): on screen
 * from the app's octave, from the MPK from the octave its keys were played in (the MPK sends its keys already moved by
 * its own octave buttons). The note it sounds stays with the key in
 * `heldKeys`, so its release ends that note whatever changed while it was held.
 */
function followKey(id: string, raw: number, source: InputSource, state: State): number {
  const position = raw + (source === 'ui' ? state.octave * 12 : 0)
  const octave = source === 'ui' ? state.octave : inferOctave(position, state.octave)
  if (followHeld.size === 0 && performance.now() - followUpAt >= FOLLOW_PHRASE_MS) followPhrase = FOLLOW_OFF
  followPhrase = followStep(followPhrase, position - 48 - 12 * octave, octave, state.scale)
  followHeld.add(id)
  return followNote(followPhrase.deg, state.key, state.scale)
}

/** Sounds and records the notes one key (or chord pad) plays, through the arpeggiator when it is on. */
function hold(id: string, note: number, played: number[], velocity: number, processed: boolean, track: Track) {
  const state = get()
  const notes = played.filter((n) => n >= 0 && n <= 127)
  if (notes.length === 0) return
  remember(recentKeys, note, velocity)
  showOnDisplay(notes, state)

  const frozen = state.freeze && state.latch && arpHeld.length > 0 && arpKeysDown === 0
  if (processed && state.arpOn && !frozen) {
    if (state.latch && arpKeysDown === 0) arpHeld = []
    arpKeysDown++
    arpHeld = [...arpHeld, ...notes.filter((n) => !arpHeld.includes(n))]
    heldKeys.set(id, { trackId: track.id, notes: [] })
    arpNotesByKey.set(id, notes)
  } else {
    const fx = liveFx(track.id, track.sound, wheelOf(track), notes, velocity)
    for (const { note: n, delay } of fx.plays) startNote(track.id, track.sound, n, fx.velocity, delay > 0 ? audioTime() + delay : undefined)
    heldKeys.set(id, { trackId: track.id, notes })
  }
  emit({ type: 'key', note, notes, velocity, held: [...[...heldKeys.values()].flatMap((h) => h.notes), ...[...arpNotesByKey.values()].flat()] })
}

const arpNotesByKey = new Map<string, number[]>()

// ---------- mod wheel effects ----------

/** The wheel as 0..127, as the MPK sends it. */
const wheelNow = (state: Pick<State, 'mod'>) => Math.round(state.mod * 127)

/** The channel live keys play now, its sound and what the wheel does there: the armed keys layer, or Groove's synth track. */
function liveTarget(state: State): { channel: string; sound: string; mode: WheelMode } | null {
  if (state.view === 'groove') {
    const track = state.groove.tracks[grooveSynthIndex(state)]
    return track ? { channel: grooveChannel(track), sound: track.sound, mode: wheelOf(track) } : null
  }
  const track = armedTrack(state)
  return { channel: track.id, sound: track.sound, mode: wheelOf(track) }
}

/** Chords played so far, so Strum can alternate its strokes. */
let strokes = 0
/** The velocity of the last live chord, which Stutter restrikes. */
let liveVelocity = 0.7

/** What live keys sound under the wheel mode: the notes with their delays, the velocity, and the effects that sound on their own. */
function liveFx(channel: string, sound: string, mode: WheelMode, notes: number[], velocity: number) {
  const wheel = wheelNow(get())
  const plain = { plays: notes.map((note) => ({ note, delay: 0 })), velocity }
  liveVelocity = velocity
  if (mode === 'mod' || wheel === 0) return plain
  const beat = secondsPerBeat()
  switch (mode) {
    case 'strum':
      return { plays: strumNotes(notes, wheel, beat, strokes++), velocity }
    case 'swell': {
      // The level climbs on the channel's gain, on the audio clock; the notes are softer too.
      const ramp = swellRamp(wheel, beat * 4)
      if (ramp) audio().swell(channel, ramp.seconds, ramp.points)
      return { ...plain, velocity: swellVelocity(velocity, wheel) }
    }
    case 'shimmer': {
      const now = audioTime()
      for (const echo of shimmerEchoes(notes, wheel, velocity, beat)) playOn(channel, sound, echo.note, echo.velocity, now + echo.delay, beat / 2)
      return plain
    }
    default:
      return plain
  }
}

/** Modulation reaches the sound only where the wheel is not doing something else. */
function applyWheel() {
  const state = get()
  const target = liveTarget(state)
  audio().setMod(target && target.mode !== 'mod' ? 0 : state.mod)
}

/** The mod wheel moved on screen (the controller's wheel, a track's effect panel), as the MPK's wheel moves it. */
export function setModWheel(value: number) {
  set({ mod: Math.min(1, Math.max(0, value)) })
  signal('wheel')
  applyWheel()
}

/** Makes a keys layer or Groove synth track the one live keys play, so its wheel effect is the one heard. */
export function focusWheelTarget(target: { layer: string } | { groove: number }) {
  if ('layer' in target) {
    if (!get().tracks.some((track) => track.id === target.layer && track.kind === 'keys')) return
    set({ armed: target.layer })
  } else {
    if (get().groove.tracks[target.groove]?.kind !== 'synth') return
    selectGrooveTrack(target.groove)
  }
  applyWheel()
}

const PREVIEW_ID = 'ui:wheel-preview'

/**
 * Holds a chord of the key around middle C on the live keys path, so the wheel effect (strum, swell, stutter, the
 * arpeggiator's density) is heard without a keyboard; `false` lets it go.
 */
export function previewWheel(down: boolean) {
  release(PREVIEW_ID)
  if (!down) return
  const state = get()
  audio()
  const root = 60 + state.key
  const notes = chordFor(root, { type: state.chordType, key: state.key, scale: state.scale, inversion: 0 })
  if (state.view === 'groove') return grooveKeyDown(PREVIEW_ID, notes, 0.8)
  hold(PREVIEW_ID, root, notes, 0.8, true, armedTrack(state))
}

/** A keys layer's wheel mode, one undo step. */
export function setLayerWheel(id: string, wheel: WheelMode) {
  if (!get().tracks.some((track) => track.id === id && track.kind === 'keys')) return
  pushUndo()
  updateTrack(id, { wheel: wheel === 'mod' ? undefined : wheel })
  applyWheel()
}

/** A loop layer's MIDI out (undefined: none), one undo step. A malformed one is not taken. */
export function setLayerMidiOut(id: string, out: MidiOut | undefined) {
  const midiOut = validMidiOut(out)
  if ((out && !midiOut) || !get().tracks.some((track) => track.id === id)) return
  pushUndo()
  updateTrack(id, { midiOut })
}

/** A Groove track's MIDI out (undefined: none), one undo step. */
export function setGrooveMidiOut(index: number, out: MidiOut | undefined) {
  const state = get()
  const midiOut = validMidiOut(out)
  if ((out && !midiOut) || !state.groove.tracks[index]) return
  editGroove(patchTrack(state.groove, index, { midiOut }))
}

/** A Groove synth track's wheel mode, one undo step. */
export function setGrooveWheel(index: number, wheel: WheelMode) {
  const state = get()
  const track = state.groove.tracks[index]
  if (!track || track.kind !== 'synth') return
  editGroove(patchTrack(state.groove, index, { wheel: wheel === 'mod' ? undefined : wheel }))
  applyWheel()
}

/** Stutter: while the wheel is up the held notes restrike every slice, on the audio clock. */
let stutterRun: (StepRun & { beats: number }) | null = null
function runStutter(state: State, horizon: number) {
  const target = liveTarget(state)
  const slice = target?.mode === 'stutter' ? stutterBeats(wheelNow(state)) : null
  const held = target ? [...heldKeys.values()].filter((entry) => entry.trackId === target.channel).flatMap((entry) => entry.notes) : []
  if (!target || slice === null || held.length === 0) {
    stutterRun = null
    return
  }
  if (!stutterRun || stutterRun.beats !== slice) {
    const run = startRun(slice)
    // Not playing, the run starts now, where the keys just sounded.
    stutterRun = { ...run, index: state.playing ? run.index : run.index + 1, beats: slice }
  }
  const seconds = slice * secondsPerBeat() * 0.9
  for (;;) {
    const time = stutterRun.origin + stepStart(stutterRun.index, slice, 50) * secondsPerBeat()
    if (time >= horizon) break
    stutterRun.index++
    for (const note of held) playOn(target.channel, target.sound, note, liveVelocity, time, seconds)
  }
}

export function keyUp(raw: number, source: InputSource) {
  const id = `${source}:${raw}`
  if (followHeld.delete(id)) followUpAt = performance.now()
  release(id)
}

function release(id: string) {
  const entry = heldKeys.get(id)
  if (!entry) return
  heldKeys.delete(id)
  stepEntry.delete(id)
  finishGrooveNote(id)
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

// Groove's keys skip the arpeggiator and its controller has no ARP or LATCH, so an arpeggio latched in another view
// would play over the song with nothing to stop it. ARP and LATCH themselves stay as set, for Play.
useStore.subscribe((state, previous) => {
  if (state.view === 'groove' && previous.view !== 'groove') clearArp()
})

// ---------- playing: pads ----------

function soundPad(index: number, velocity: number, time = audioTime()) {
  const state = get()
  const track = drumTrack(state)
  drumOn(track.id, track.id, track.sound, index, velocity, velocity, time)
  flash('pad', index, time, 0.09)
  const beat = recordable(time)
  if (beat !== null) addNote(track.id, beat, 0.25, index, velocity)
}

/** `index` is 0-15 across both banks. */
export function padDown(index: number, velocity: number) {
  const state = get()
  const level = state.fullLevel ? 1 : velocity
  const play = padPlayOf(state)
  if (play === 'groove') return groovePadDown(index, level)
  if (play === 'chords') return chordPadDown(index, level)
  if (play === 'steps') return stepPadDown(index)
  remember(recentPads, index, level)
  if (state.noteRepeat) heldPads.set(index, level)
  else soundPad(index, level)
  // The sound step edit opens on is the last drum pad played.
  set((s) => ({ stepPad: index, activePads: [...s.activePads.filter((p) => p !== index), index], lcd: { big: padNameOf(drumTrack(s).sound, index, s.sampleNames), sub: `Pad ${(index % 8) + 1} · Bank ${index < 8 ? 'A' : 'B'}` } }))
  emit({ type: 'pad', index, velocity: level })
}

/** In chord pad mode a pad plays a chord of the key on the armed keys layer, like a key held with Chord on. */
function chordPadDown(index: number, velocity: number) {
  const state = get()
  const id = `pad:${index}`
  if (heldKeys.has(id)) release(id)
  const track = armedTrack(state)
  const chord = chordPad(index, state.key, state.scale)
  flash('pad', index, audioTime(), 0.09)
  hold(id, chord.notes[0], chord.notes, velocity, true, track)
  set((s) => ({ activePads: [...s.activePads.filter((p) => p !== index), index] }))
}

/** In step edit a pad is one sixteenth of the shown bar: pressing it adds or removes a hit of the edited sound. */
function stepPadDown(step: number) {
  const state = get()
  const track = drumTrack(state)
  const bar = stepBarOf(state)
  const beats = loopBeats(state)
  pushUndo()
  const notes = toggleDrumStep(track.notes, state.stepPad, bar, step, beats)
  updateTrack(track.id, { notes })
  const on = drumSteps(notes, state.stepPad, bar, beats)[step]
  if (on) drumOn(track.id, track.id, track.sound, state.stepPad, 0.8, 0.8, audioTime())
  const name = padNameOf(track.sound, state.stepPad, state.sampleNames)
  set((s) => ({ activePads: [...s.activePads.filter((p) => p !== step), step], lcd: { big: on ? name : '—', sub: `Step ${step + 1} · Bar ${bar + 1}` } }))
}

/** Moves step edit to another bar of the loop, wrapping at either end. */
export function stepToBar(delta: number) {
  const state = get()
  const bars = loopBeats(state) / 4
  set({ stepBar: (((stepBarOf(state) + delta) % bars) + bars) % bars })
}

export function padUp(index: number) {
  if (padPlayOf(get()) === 'groove') groovePadUp(index)
  release(`pad:${index}`)
  heldPads.delete(index)
  padPressures.delete(index)
  set((s) => ({ activePads: s.activePads.filter((p) => p !== index), padPressure: padPressures.size ? s.padPressure : 0 }))
}

/** Pressure on each pad held now, 0-1, as the MPK reports it (polyphonic aftertouch on the pad channel). */
const padPressures = new Map<number, number>()

/**
 * Pressure on a held pad, or on every held pad when the device sends channel pressure (`index` null). A held chord
 * pad follows it in level (and a plugin gets it as aftertouch); drum pads use it for their note repeats.
 */
export function padPressure(index: number | null, value: number) {
  const state = get()
  const indexes = index === null ? state.activePads : state.activePads.includes(index) ? [index] : []
  for (const pad of indexes) {
    padPressures.set(pad, value)
    const chord = heldKeys.get(`pad:${pad}`)
    if (chord) engine?.setPressure(chord.trackId, chord.notes, value)
  }
  set({ padPressure: value })
}

/** The plugin's own text for a parameter's value, or a percentage when it gives none. */
const paramText = (param: KnobParam) => param.text || `${Math.round(param.value * 100)}%`

/**
 * The knob last turned on a plugin parameter and where it was turned to, before quantizing. A stepped parameter
 * (a waveform, an octave) moves only every few small turns; quantizing each turn from the shown value would stick.
 */
let knobTurn: { channelId: string; id: number; value: number } | null = null
/** The screen line naming the plugin parameter last turned, so its text can follow when the plugin sends it. */
let knobScreen: { channelId: string; id: number; sub: string } | null = null

/** Where a knob stands for a relative turn: on a plugin parameter, where it was last turned to when that is still so. */
export function knobPosition(index: number): number {
  const state = get()
  const plugin = pluginKnob(state, index)
  if (plugin && knobTurn && knobTurn.channelId === plugin.channelId && knobTurn.id === plugin.param.id) {
    if (Math.abs(quantizeParam(knobTurn.value, plugin.param.steps) - plugin.param.value) < 1e-6) return knobTurn.value
  }
  return knobValue(state, index)
}

/** The name the screen gives the layer the knobs act on: Layer N, or in Groove the synth track. */
function knobTargetName(state: State): string {
  if (state.view === 'groove') return grooveTrackName(state, grooveKnobIndex(state))
  return `${STRINGS[state.lang].layer} ${state.tracks.filter((t) => t.kind === 'keys').indexOf(armedTrack(state)) + 1}`
}

function turnPluginKnob(state: State, channelId: string, param: KnobParam, position: number) {
  knobTurn = { channelId, id: param.id, value: position }
  const value = quantizeParam(position, param.steps)
  // Echoes come back rounded to six decimals: within that, a stepped parameter is already on this step.
  if (Math.abs(value - param.value) > 1e-6) setPluginParam(channelId, param.id, value)
  const sub = `${knobTargetName(state)} · ${param.title || param.shortTitle}`
  knobScreen = { channelId, id: param.id, sub }
  set({ lcd: { big: paramText({ ...param, value }), sub, label: paramLabel(param) } })
}

/**
 * Turns a knob. Every knob but the pad volume acts on the armed layer only; on a layer playing a plugin, a knob the
 * plugin maps (`knobParams`) sets that plugin parameter instead of the layer's own value.
 */
export function setKnob(index: number, value: number) {
  const clamped = Math.min(1, Math.max(0, value))
  const state = get()
  const plugin = pluginKnob(state, index)
  if (plugin) {
    turnPluginKnob(state, plugin.channelId, plugin.param, clamped)
    signal('knob')
    return
  }
  const label = KNOB_LABELS[KNOBS[index]][state.lang]
  if (state.view === 'groove') {
    const at = grooveKnobIndex(state)
    const track = state.groove.tracks[at]
    if (track) {
      const knob = grooveKnob(index)
      const lcd = { big: `${Math.round(clamped * 100)}%`, sub: `${grooveTrackName(state, at)} · ${KNOB_LABELS[KNOBS[knob]][state.lang]}` }
      if (recordsAutomation(state)) recordKnob(state, at, knob, clamped, lcd)
      else set({ groove: setPartKnobs(state.groove, at, grooveKnobs(state.groove, track).map((v, i) => (i === knob ? clamped : v))), lcd })
    }
  } else if (index === PADS_VOLUME_KNOB) {
    set({ knobs: state.knobs.map((v, i) => (i === index ? clamped : v)), lcd: { big: `${Math.round(clamped * 100)}%`, sub: label } })
  } else {
    const track = armedTrack(state)
    const layer = state.tracks.filter((t) => t.kind === 'keys').indexOf(track) + 1
    updateTrack(track.id, { knobs: layerKnobs(state, track).map((v, i) => (i === index ? clamped : v)) })
    set({ lcd: { big: `${Math.round(clamped * 100)}%`, sub: `${STRINGS[state.lang].layer} ${layer} · ${label}` } })
  }
  refreshMix()
  signal('knob')
}

/** Whether a knob turn now writes automation: Groove recording with Automation on, past the count-in. */
const recordsAutomation = (state: State) =>
  state.grooveAutomation && state.recording && state.playing && recordingView === 'groove' && beatAt(audioTime()) >= 0

/**
 * Writes a knob turn into its lane in the part playing, at the fractional step playing, over what the turn passed since
 * it last wrote in this pass. The part's own knobs stay as they are; the hand's value plays and shows until Record ends.
 */
function recordKnob(state: State, index: number, knob: number, value: number, lcd: State['lcd']) {
  const track = state.groove.tracks[index]
  const absolute = beatAt(audioTime()) * 4
  const at = automationPosition(state.groove, absolute, state.grooveMode)
  const key = `${track.id}:${knob}`
  const latch = latches.get(key)
  const same = latch && latchedAt(track.id, knob, at.part, absolute) ? latch : null
  const groove = writeAutomation(state.groove, index, knob, at.part, same ? same.at : null, at.step, value)
  if (groove === state.groove) {
    set({ lcd: { big: STRINGS[state.lang].grooveAutomationFull, sub: lcd.sub } })
    return
  }
  // The lane's values for the next few tenths of a second are already queued: from now on the hand plays instead.
  if (!same) engine?.cancelMix(grooveChannel(track))
  latches.set(key, { trackId: track.id, knob, part: at.part, passEnd: at.passStart + state.groove.parts[at.part].length, at: at.step })
  writtenLanes.set(`${at.part}:${key}`, { part: at.part, track: track.id, knob })
  set({ groove, grooveLive: { ...state.grooveLive, [key]: value }, lcd })
  // The cancel dropped the channel's other lanes too.
  if (!same) requeueGrooveMix(new Set([track.id]))
}

/** Turns automation recording on or off; turning it off lets go of the lanes being written. */
export function toggleGrooveAutomation() {
  const on = !get().grooveAutomation
  if (!on) endAutomationTake()
  set({ grooveAutomation: on })
}

/** Removes the selected track's lanes in the part being edited, as one undo step; its own knobs play again. */
export function clearGrooveAutomation() {
  const state = get()
  const index = grooveKnobIndex(state)
  const groove = clearAutomation(state.groove, index)
  if (groove === state.groove) return
  const track = state.groove.tracks[index]
  for (const knob of KNOBS.keys()) latches.delete(`${track.id}:${knob}`)
  // Its values queued ahead would land after the clear.
  engine?.cancelMix(grooveChannel(track))
  editGroove(groove)
  requeueGrooveMix(new Set([track.id]))
}

/** Puts a knob back to its default: the plugin's own default for a plugin parameter. */
export function resetKnob(index: number) {
  const state = get()
  const track = state.view === 'groove' ? state.groove.tracks[grooveKnobIndex(state)] : undefined
  // A Groove drum track's knobs go back to its kit's, not to the loop's.
  const fallback = track?.kind === 'drums' ? grooveDrumKnobs(state.groove.kit)[grooveKnob(index)] : DEFAULT_KNOBS[index]
  setKnob(index, pluginKnob(state, index)?.param.default ?? fallback)
}

// Each Groove part has its own knobs: a part picked, added, removed or synced, an undo, or another play mode moves the mix.
useStore.subscribe((state, previous) => {
  if (state.groove === previous.groove && state.grooveMode === previous.grooveMode) return
  // Lane values queued from the part that was playing would land after the switch, and a part without lanes would
  // never set them back. Not on Song mode's own part changes: Follow moves the edited part at every one of them.
  const switched = state.grooveMode !== previous.grooveMode || (state.grooveMode === 'part' && state.groove.part !== previous.groove.part)
  const cancel = switched && state.playing && state.view === 'groove'
  if (cancel) for (const track of state.groove.tracks) engine?.cancelMix(grooveChannel(track))
  refreshMix()
  if (cancel) requeueGrooveMix()
})

// Back in Groove while playing, the lanes start again from where the playhead is.
useStore.subscribe((state, previous) => {
  if (state.view === 'groove' && previous.view !== 'groove' && state.playing) laneResync = true
})

useStore.subscribe((state, previous) => {
  if (state.pluginParams === previous.pluginParams) return
  if (sendMapping(state) !== sendMapping(previous)) refreshMix()
  // The screen shows the plugin's text for the value a knob just set once the plugin has said what it is.
  const screen = knobScreen
  if (screen && state.lcd.sub === screen.sub) {
    const param = state.pluginParams[screen.channelId]?.knobs.find((knob) => knob?.id === screen.id)
    if (param && paramText(param) !== state.lcd.big) set({ lcd: { ...state.lcd, big: paramText(param) } })
  }
})

export function setOctave(octave: number) {
  set({ octave: Math.min(4, Math.max(-4, octave)) })
  signal('octave')
}

/**
 * Switches a track's sound; a layer's knobs move to that sound's recommended settings. Choosing a layer's sound
 * also arms it, so the knobs on screen show those settings and the next key played previews the sound; choosing a pad
 * layer's kit arms it for the pads, so they show and play that kit.
 */
export function selectSound(trackId: string, sound: string) {
  set((state) => {
    const tracks = state.tracks.map((track) => (track.id === trackId ? withSound(track, sound, state.knobs) : track))
    const track = tracks.find((t) => t.id === trackId)
    if (!track) return { tracks }
    return track.kind === 'keys' ? { tracks, armed: track.id } : { tracks, armedPads: track.id }
  })
  refreshMix()
  signal('sound')
}

// ---------- Groove view ----------

/** The last notes put on a synth step: a synth pad released without new notes repeats them. */
let lastGrooveNotes: number[] = []
/** Keys held while writing into the picked step: together they make one chord, one undo step. */
const stepEntry = new Set<string>()
let stepEntryNotes: number[] = []
/** Keys recorded live, so their release sets the step's length. */
const grooveLive = new Map<string, { index: number; part: number; step: number; beat: number }>()
/** `trackId:absoluteStep` of notes recorded live ahead of their step, which already sounded. */
const grooveSkip = new Set<string>()
/** A synth step held on a pad, and whether keys wrote into it while held. */
let padHold: { step: number; entered: boolean } | null = null

export function grooveTrackName(state: State, index: number): string {
  const track = state.groove.tracks[index]
  if (!track) return ''
  if (track.kind === 'drums') return padNameOf(state.groove.kit, track.pad, {})
  return `${STRINGS[state.lang].grooveSynth} ${state.groove.tracks.filter((t) => t.kind === 'synth').indexOf(track) + 1}`
}

function previewGrooveStep(track: GrooveTrack, notes: number[], velocity = 0.8) {
  if (track.kind === 'drums') {
    const to = grooveDrumHit(get(), track, track.pad, velocity)
    drumOn(grooveChannel(track), to.channel, get().groove.kit, track.pad, to.velocity, velocity, audioTime())
  } else for (const note of notes) playOn(grooveChannel(track), track.sound, note, velocity, audioTime(), 0.3)
}

function editGroove(groove: Groove) {
  pushUndo()
  set({ groove })
}

/** Keys in Groove: they play the synth track, fill the picked step, or record onto the nearest step. */
function grooveKeyDown(id: string, played: number[], velocity: number) {
  const state = get()
  const index = grooveSynthIndex(state)
  const track = state.groove.tracks[index]
  const notes = played.filter((n) => n >= 0 && n <= 127)
  if (!track || notes.length === 0) return
  const channel = grooveChannel(track)
  const fx = liveFx(channel, track.sound, wheelOf(track), notes, velocity)
  const now = audioTime()
  for (const { note, delay } of fx.plays) startOn(channel, track.sound, note, fx.velocity, delay > 0 ? now + delay : undefined)
  heldKeys.set(id, { trackId: channel, notes })
  set((s) => ({ activeKeys: [...s.activeKeys.filter((n) => !notes.includes(n)), ...notes] }))
  showOnDisplay(notes, state)

  const step = state.grooveStep
  if (step !== null && state.groove.tracks[state.grooveTrack]?.kind === 'synth') {
    if (stepEntry.size === 0) {
      pushUndo()
      stepEntryNotes = []
    }
    stepEntry.add(id)
    stepEntryNotes = [...stepEntryNotes, ...notes]
    lastGrooveNotes = stepEntryNotes
    if (padHold) padHold.entered = true
    set({ groove: setStepNotes(state.groove, state.grooveTrack, step, stepEntryNotes, velocity) })
    return
  }
  const chord = grooveLive.size > 0
  lastGrooveNotes = chord ? [...lastGrooveNotes, ...notes] : notes
  if (!state.recording || !state.playing || state.countingIn) return
  const beat = beatAt(audioTime())
  const absolute = Math.round(beat * 4)
  // In Song mode the note goes into the part playing at that step, on the track's own step.
  const { part, step: at } = positionAt(state.groove, absolute, state.grooveMode, index)
  // Keys pressed together land as one chord on the same step.
  const existing = chord ? stepsOf(state.groove, index, part)[at]?.notes ?? [] : []
  set({ groove: setStepNotes(state.groove, index, at, [...existing, ...notes], velocity, 1, part) })
  grooveLive.set(id, { index, part, step: at, beat })
  grooveSkip.add(`${track.id}:${absolute}`)
}

/** A key recorded live sets its step's length when it is let go. */
function finishGrooveNote(id: string) {
  const live = grooveLive.get(id)
  if (!live) return
  grooveLive.delete(id)
  const groove = get().groove
  const cell = stepsOf(groove, live.index, live.part)[live.step]
  if (!cell) return
  const gate = Math.min(GROOVE_STEPS, Math.max(1, Math.round((beatAt(audioTime()) - live.beat) * 4)))
  set({ groove: setStepNotes(groove, live.index, live.step, cell.notes, cell.velocity, gate, live.part) })
}

/** A pad in Groove is a step of the picked track on the shown page. */
function groovePadDown(pad: number, velocity: number) {
  const state = get()
  const index = state.grooveTrack
  const track = state.groove.tracks[index]
  const step = state.groovePage * PAGE_STEPS + pad
  if (!track || step >= trackLength(state.groove, index)) return
  set((s) => ({ activePads: [...s.activePads.filter((p) => p !== pad), pad] }))
  if (track.kind === 'drums') return grooveCell(index, step, velocity)
  padHold = { step, entered: false }
  const cell = stepsOf(state.groove, index)[step]
  if (cell) previewGrooveStep(track, cell.notes, cell.velocity)
  set({ grooveStep: step, lcd: { big: `Step ${step + 1}`, sub: cell ? cell.notes.map(noteLabel).join(' ') : grooveTrackName(state, index) } })
}

function groovePadUp(pad: number) {
  const state = get()
  const hold = padHold
  if (!hold || hold.step !== state.groovePage * PAGE_STEPS + pad) return
  padHold = null
  if (!hold.entered) {
    // A tap with no keys: clears a filled step, or fills an empty one with the last notes.
    const track = state.groove.tracks[state.grooveTrack]
    const filled = Boolean(stepsOf(state.groove, state.grooveTrack)[hold.step])
    const notes = filled ? [] : lastGrooveNotes.length ? lastGrooveNotes : [60 + state.key]
    editGroove(setStepNotes(state.groove, state.grooveTrack, hold.step, notes))
    if (track && !filled) previewGrooveStep(track, notes)
  }
  set({ grooveStep: null })
}

/**
 * A click on a step of the grid. A drum step turns its hit on or off; a synth step is
 * picked (or unpicked) for the keys to fill.
 */
export function grooveCell(index: number, step: number, velocity = 0.8) {
  const state = get()
  const track = state.groove.tracks[index]
  if (!track || step >= trackLength(state.groove, index)) return
  if (track.kind === 'drums') {
    const groove = toggleHit(state.groove, index, step, velocity)
    const on = Boolean(stepsOf(groove, index)[step])
    editGroove(groove)
    if (on) previewGrooveStep(track, [], velocity)
    set({ grooveTrack: index, grooveStep: null, lcd: { big: on ? grooveTrackName(state, index) : '—', sub: `Step ${step + 1}` } })
    return
  }
  const picked = state.grooveTrack === index && state.grooveStep === step
  const cell = stepsOf(state.groove, index)[step]
  if (!picked && cell) previewGrooveStep(track, cell.notes, cell.velocity)
  set({ grooveTrack: index, grooveStep: picked ? null : step, groovePage: Math.floor(step / PAGE_STEPS) })
}

export function clearGrooveStep() {
  const state = get()
  if (state.grooveStep === null || !stepsOf(state.groove, state.grooveTrack)[state.grooveStep]) return
  editGroove(clearStep(state.groove, state.grooveTrack, state.grooveStep))
}

/** Splits the picked synth step from the one before it, so a repeated note plays again, or joins it back. */
export function toggleGrooveSplit() {
  const state = get()
  if (state.grooveStep === null) return
  const groove = toggleSplit(state.groove, state.grooveTrack, state.grooveStep)
  if (groove !== state.groove) editGroove(groove)
}

/** Picks a filled or empty step of any track without changing it, for its options (a right-click on the grid). */
export function pickGrooveStep(index: number, step: number) {
  const state = get()
  if (!state.groove.tracks[index] || step >= trackLength(state.groove, index)) return
  set({ grooveTrack: index, grooveStep: step, groovePage: Math.floor(step / PAGE_STEPS) })
}

/** Sets the picked step's probability, ratchet or accent. One undo step. */
export function setGrooveStepOptions(options: StepOptions) {
  const state = get()
  if (state.grooveStep === null) return
  const groove = setStepOptions(state.groove, state.grooveTrack, state.grooveStep, options)
  if (groove !== state.groove) editGroove(groove)
}

/** The steps a track loops on; 64 or more plays each part's whole length. One undo step. */
export function setGrooveTrackLength(index: number, length: number) {
  const state = get()
  const groove = setTrackLength(state.groove, index, length)
  if (groove === state.groove) return
  editGroove(groove)
  // A picked step the track no longer plays is let go.
  if (state.grooveStep !== null && index === state.grooveTrack && state.grooveStep >= trackLength(groove, index)) set({ grooveStep: null })
}

/** A track's own swing, 50 (straight) to 75. One undo step. */
export function setGrooveTrackSwing(index: number, swing: number) {
  const state = get()
  const groove = setTrackSwing(state.groove, index, swing)
  if (groove !== state.groove) editGroove(groove)
}

export function clearGrooveTrack(index: number) {
  const state = get()
  if (!state.groove.tracks[index] || stepsOf(state.groove, index).every((step) => step === null)) return
  editGroove(clearGrooveRow(state.groove, index))
}

/** A new random stream for one Generate or Mutate press; the seed is kept nowhere, so each press differs. */
const freshRandom = () => seededRandom(Math.floor(Math.random() * 2 ** 32))

/** Fills the selected track of the edited part from the song's key and scale. One undo step. */
export function generateGrooveTrack() {
  const state = get()
  if (!state.groove.tracks[state.grooveTrack]) return
  const row = generateTrack(state.groove, state.groove.part, state.grooveTrack, { key: state.key, scale: state.scale }, freshRandom())
  editGroove(withRow(state.groove, state.grooveTrack, row))
  set({ grooveStep: null })
}

/** Fills every track of the edited part with a starter pattern in the song's key and scale. One undo step. */
export function generateGroovePart() {
  const state = get()
  const rand = freshRandom()
  const next = state.groove.tracks.reduce(
    (groove, _, index) => withRow(groove, index, generateTrack(groove, groove.part, index, { key: state.key, scale: state.scale }, rand)),
    state.groove,
  )
  editGroove(next)
  set({ grooveStep: null })
}

/** Changes some of the selected track's hits in the edited part. One undo step, and none when the track is empty. */
export function mutateGrooveTrack() {
  const state = get()
  if (stepsOf(state.groove, state.grooveTrack).every((step) => step === null)) return
  const row = mutateTrack(state.groove, state.groove.part, state.grooveTrack, MUTATE_DEFAULT, { key: state.key, scale: state.scale }, freshRandom())
  editGroove(withRow(state.groove, state.grooveTrack, row))
  set({ grooveStep: null })
}

export function selectGrooveTrack(index: number) {
  const state = get()
  if (!state.groove.tracks[index]) return
  set({ grooveTrack: index, grooveStep: null, lcd: { big: grooveTrackName(state, index), sub: 'Groove' } })
}

/** The length of the part being edited. */
export function setGrooveLength(length: GrooveLength) {
  const state = get()
  if (partLength(state.groove) === length) return
  editGroove(setPartLength(state.groove, length))
  set({ groovePage: Math.min(state.groovePage, length / PAGE_STEPS - 1) })
}

/** Navigating by hand while playing stops the view following the playhead, or it would jump straight back. */
const stopFollowing = () => (get().playing ? { grooveFollow: false } : {})

/** Moves the pads and the grid by pages of 16 steps, wrapping around the part. */
export function setGroovePage(delta: number) {
  const state = get()
  const pages = partLength(state.groove) / PAGE_STEPS
  const page = (((state.groovePage + delta) % pages) + pages) % pages
  set({ groovePage: page, grooveStep: null, ...stopFollowing(), lcd: { big: `${page * PAGE_STEPS + 1}-${(page + 1) * PAGE_STEPS}`, sub: grooveSub(state) } })
}

export const showGroovePage = (page: number) => setGroovePage(page - get().groovePage)

/** The screen's second line in Groove: the part being edited. */
function grooveSub(state: State): string {
  return `${STRINGS[state.lang].groovePart} ${state.groove.parts[state.groove.part]?.name ?? ''}`
}

/** Edits another part. The page goes back to the first one; the arrangement stays as it is. */
export function selectGroovePart(index: number) {
  const state = get()
  const groove = selectPart(state.groove, index)
  if (groove === state.groove) return
  // In Part mode the part picked is the one that plays, so following it can go on.
  set({ groove, groovePage: 0, grooveStep: null, ...(state.grooveMode === 'song' ? stopFollowing() : {}) })
  set({ lcd: { big: groove.parts[index].name, sub: STRINGS[state.lang].groovePart } })
}

/** The encoder's SHIFT + push: the next part, wrapping around. */
function nextGroovePart(delta: number) {
  const groove = get().groove
  selectGroovePart((groove.part + delta + groove.parts.length) % groove.parts.length)
}

/** A new part, empty or a copy of the one being edited, added to the end of the song and edited next. */
export function addGroovePart(copy: boolean) {
  const state = get()
  const groove = addPart(state.groove, copy ? state.groove.part : undefined)
  if (groove === state.groove) return
  editGroove(groove)
  set({ groovePage: 0, grooveStep: null })
}

export function removeGroovePart(index: number) {
  const state = get()
  const groove = removePart(state.groove, index)
  if (groove === state.groove) return
  editGroove(groove)
  set({ groovePage: 0, grooveStep: null })
}

export function renameGroovePart(index: number, name: string) {
  const state = get()
  const groove = renamePart(state.groove, index, name)
  if (groove !== state.groove) editGroove(groove)
}

/** Arrangement edits: add a slot for a part, remove, move or repeat one. Each is one undo step. */
export function editGrooveSong(edit: { add: number } | { remove: number } | { move: number; delta: number } | { repeat: number; repeats: number }) {
  const state = get()
  const groove =
    'add' in edit ? addSlot(state.groove, edit.add)
    : 'remove' in edit ? removeSlot(state.groove, edit.remove)
    : 'move' in edit ? moveSlot(state.groove, edit.move, edit.delta)
    : setRepeats(state.groove, edit.repeat, edit.repeats)
  if (groove !== state.groove) editGroove(groove)
}

/** Part loops the part being edited; Song plays the arrangement. */
export function setGrooveMode(mode: State['grooveMode']) {
  const state = get()
  if (state.grooveMode === mode) return
  set({ grooveMode: mode, lcd: { big: STRINGS[state.lang][mode === 'song' ? 'grooveSong' : 'groovePart'], sub: 'Groove' } })
}

export const toggleGrooveFollow = () => set({ grooveFollow: !get().grooveFollow })

/**
 * Where Groove is playing now, for the playhead, or null when it is not. With Follow on, the page (and in Song
 * mode the part being edited) moves with it; called from the view's animation frame, so it changes what is shown
 * when the step is heard, not when it is scheduled ahead.
 */
export function grooveNow(): { part: number; step: number; slot: number; tracks: number[] } | null {
  const state = get()
  if (!state.playing || state.view !== 'groove') return null
  const beat = positionBeats()
  if (beat < 0) return null
  const at = positionAt(state.groove, Math.floor(beat * 4), state.grooveMode)
  if (state.grooveFollow && state.grooveStep === null && padHold === null) {
    const page = Math.floor(at.step / PAGE_STEPS)
    if (at.part !== state.groove.part) set({ groove: { ...state.groove, part: at.part }, groovePage: page })
    else if (page !== state.groovePage) set({ groovePage: page })
  }
  // Each row's own step: a track shorter than the part loops on its own length.
  return { ...at, tracks: state.groove.tracks.map((_, index) => positionAt(state.groove, Math.floor(beat * 4), state.grooveMode, index).step) }
}

export function setGrooveKit(kit: string) {
  const state = get()
  if (state.groove.kit === kit) return
  // A kit carries its own reverb, as on the loop's pads: the drum tracks' reverb knob moves to the new kit's.
  // Every part keeps its own other knobs.
  const reverb = grooveDrumKnobs(kit)[KNOBS.indexOf('reverb')]
  const groove = state.groove.tracks.reduce(
    (next, track, index) =>
      track.kind === 'drums' ? mapTrackKnobs(next, index, (_, part) => grooveKnobs(state.groove, track, part).map((v, i) => (i === KNOBS.indexOf('reverb') ? reverb : v))) : next,
    state.groove,
  )
  editGroove({ ...groove, kit })
  refreshMix()
}

export function setGrooveDrumPad(index: number, pad: number) {
  const state = get()
  const track = state.groove.tracks[index]
  if (!track || track.kind !== 'drums') return
  editGroove(patchTrack(state.groove, index, { pad }))
  previewGrooveStep({ ...track, pad }, [])
}

/**
 * A synth track's new sound (for the whole song) brings its recommended knobs to every part, each part keeping its own
 * volume, like a loop layer's; it selects the track so the knobs show them.
 */
export function selectGrooveSound(index: number, sound: string) {
  const state = get()
  const track = state.groove.tracks[index]
  if (!track || track.kind !== 'synth') return
  const volume = KNOBS.indexOf('keysVolume')
  const knobs = mapTrackKnobs(state.groove, index, (_, part) => [...recommendedKnobs(sound), grooveKnobs(state.groove, track, part)[volume]])
  editGroove(patchTrack(knobs, index, { sound }))
  if (state.grooveTrack !== index) set({ grooveTrack: index, grooveStep: null })
  refreshMix()
}

/**
 * Copies the knobs of the part being edited to every other part: the selected track's, or every track's. One undo
 * step; after it each part is edited on its own again.
 */
export function syncGrooveKnobs(scope: 'track' | 'all') {
  const state = get()
  if (state.groove.parts.length < 2) return
  editGroove(syncKnobs(state.groove, scope === 'track' ? grooveKnobIndex(state) : undefined))
  const t = STRINGS[state.lang]
  set({ lcd: { big: t.grooveSynced, sub: scope === 'track' ? grooveTrackName(state, grooveKnobIndex(state)) : t.grooveSyncAllShort } })
  refreshMix()
}

/** Soloes a Groove track, or clears the solo when it is already the soloed one. */
export function toggleGrooveSolo(index: number) {
  const state = get()
  const track = state.groove.tracks[index]
  if (track) set({ grooveSoloId: grooveSolo(state.groove, state.grooveSoloId) === track.id ? null : track.id })
}

export function toggleGrooveMute(index: number) {
  const state = get()
  const track = state.groove.tracks[index]
  if (track) set({ groove: patchTrack(state.groove, index, { muted: !track.muted }) })
}

/**
 * A new Groove track, selected: a synth track on the E-Piano with its recommended knobs, or a drum track on the first pad
 * of the kit no drum track plays yet, with the kit's knobs. Every part gets it. One undo step.
 */
export function addGrooveTrackOf(kind: 'drums' | 'synth') {
  const state = get()
  const knobs = kind === 'drums' ? grooveDrumKnobs(state.groove.kit) : [...recommendedKnobs('epiano'), DEFAULT_KNOBS[KNOBS.indexOf('keysVolume')]]
  const groove = addGrooveTrack(state.groove, kind === 'drums' ? { kind } : { kind, sound: 'epiano' }, knobs)
  if (groove === state.groove) return
  editGroove(groove)
  selectGrooveTrack(groove.tracks.findIndex((track) => !state.groove.tracks.includes(track)))
  refreshMix()
}

/** Removes a Groove track and its steps in every part, as one undo step. The last drum track and synth track stay. */
export function removeGrooveTrackAt(index: number) {
  const state = get()
  const groove = removeGrooveTrack(state.groove, index)
  if (groove === state.groove) return
  editGroove(groove)
  const selected = state.grooveTrack > index ? state.grooveTrack - 1 : Math.min(state.grooveTrack, groove.tracks.length - 1)
  // A later track can take the removed one's id: the solo must not pass to it.
  const grooveSoloId = state.grooveSoloId === state.groove.tracks[index].id ? null : state.grooveSoloId
  set({ ...grooveCursor(groove, selected, state.groovePage), grooveStep: null, grooveSoloId })
  refreshMix()
}

// ---------- actions shared by on-screen buttons, shortcuts and learned hardware buttons ----------

export function runAction(id: ActionId) {
  const state = get()
  switch (id) {
    case 'play': return togglePlay()
    case 'record':
    case 'overdub': return toggleRecord()
    // The loop always repeats here, so LOOP steps through its length instead: 1, 2, 4, 8 bars. In Groove it
    // switches between playing the part and the whole song.
    case 'loop':
      if (state.view === 'groove') return setGrooveMode(state.grooveMode === 'part' ? 'song' : 'part')
      return setBars(state.bars >= 8 ? 1 : state.bars * 2)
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
    lessonsEnabled: state.showLessons,
  })
  if (tip.id !== state.tip.id || tip.action !== state.tip.action) set({ tip })
}

// ---------- MIDI in ----------

let midiAccess: AccessLike | undefined

/**
 * Opens the MIDI ports: through the app's helper process where there is one (Windows), else through Web MIDI. On
 * Windows the page must never ask for Web MIDI when the helper runs: Chromium's session there freezes the whole page
 * when the device is unplugged.
 */
let connecting: Promise<void> | undefined

export function connectMidi(): Promise<void> {
  connecting ??= openMidi().finally(() => (connecting = undefined))
  return connecting
}

async function openMidi() {
  if (midiAccess) return
  const bridge = window.compas?.midi
  if (bridge && (await bridge.available().catch(() => false))) {
    try {
      midiAccess = await helperAccess(bridge)
    } catch {
      return set({ midiStatus: 'denied' })
    }
  } else {
    if (!('requestMIDIAccess' in navigator)) return set({ midiStatus: 'unsupported' })
    try {
      // SysEx is only read (shown in the monitor); the app works the same without it.
      midiAccess = webAccess(await navigator.requestMIDIAccess({ sysex: true }).catch(() => navigator.requestMIDIAccess({ sysex: false })))
    } catch {
      return set({ midiStatus: 'denied' })
    }
  }
  midiAccess.onstatechange = scheduleAttach
  attachPorts()
  set({ midiStatus: 'ready' })
}

/** Releases every MIDI port so another program can use the MPK; Connect takes them back. */
export async function disconnectMidi() {
  const access = midiAccess
  if (!access) return
  clearTimeout(attachTimer)
  releaseDevice()
  handBackDevice()
  releaseSent(() => true)
  access.onstatechange = null
  midiAccess = undefined
  outputs = []
  connectedInputs = new Set()
  const ports: PortLike[] = [...access.inputs.values(), ...access.outputs.values()]
  for (const port of ports) if (port.type === 'input') port.onmidimessage = null
  await Promise.all(ports.map((port) => port.close().catch(() => undefined)))
  await access.release?.().catch(() => undefined)
  identityAsked = undefined
  set({ midiStatus: 'released', inputs: [], outputs: [], portBusy: false, firmware: null, openMpk4: false })
}

/**
 * Unplugging fires one state change per port; they are handled together once the device has settled,
 * instead of reopening every port several times while it is still going away.
 */
let attachTimer: ReturnType<typeof setTimeout> | undefined
const scheduleAttach = () => {
  clearTimeout(attachTimer)
  attachTimer = setTimeout(attachPorts, 150)
}

let connectedInputs = new Set<string>()

/**
 * Forgets everything the device was holding. A key, pad, SHIFT or sustain pedal that was down when the cable came out
 * never sends its release; a SHIFT left down would keep the pads silent even after plugging back in.
 */
function releaseDevice() {
  for (const id of [...heldKeys.keys()]) if (id.startsWith('midi:')) release(id)
  for (const index of [...get().activePads]) padUp(index)
  deviceShift = false
  lastControl = { key: '', port: '', time: 0 }
  clockPulses = []
  clockInput = null
  padPressures.clear()
  set({ shift: false, sustain: false, bend: 0, padPressure: 0 })
  engine?.setSustain(false)
  engine?.setBend(0)
}

function attachPorts() {
  if (!midiAccess) return
  const describe = (port: PortLike): PortInfo => ({ id: port.id, name: port.name ?? port.id, role: portRole(port.name ?? '') })
  const inputs = [...midiAccess.inputs.values()].filter((port) => port.state === 'connected')
  const ids = new Set(inputs.map((input) => input.id))
  if ([...connectedInputs].some((id) => !ids.has(id))) releaseDevice()
  connectedInputs = ids
  set({ portBusy: false })
  for (const input of inputs) {
    const role = portRole(input.name ?? '')
    input.onmidimessage = (message) => message.data && handleMidi(message.data, role, input.id)
    // On Windows a port another program holds exclusively (a DAW, usually) fails to open.
    if (input.connection !== 'open') input.open().catch(() => set({ portBusy: true }))
  }
  outputs = [...midiAccess.outputs.values()].filter((port) => port.state === 'connected')
  const daw = dawOutput()
  setDisplayOutput(daw)
  askIdentity(daw)
  set({ openMpk4: inputs.some((input) => isOpenMpk4(input.name ?? '')), inputs: inputs.map(describe), outputs: outputs.map(describe) })
}

/** The screen and the pad lights are driven through the MPK's DAW port (see `isScreenPort`). */
function dawOutput(): OutputLike | undefined {
  if (!midiAccess?.sysexEnabled) return undefined
  return [...midiAccess.outputs.values()].find((port) => port.state === 'connected' && isScreenPort(port.name ?? ''))
}

/** The output the identity request already went to; the request is sent once per connection, not on every port change. */
let identityAsked: string | undefined
function askIdentity(port: OutputLike | undefined) {
  if (!port) {
    identityAsked = undefined
    if (get().firmware) set({ firmware: null })
    return
  }
  if (identityAsked === port.id) return
  identityAsked = port.id
  try {
    port.send(IDENTITY_REQUEST)
  } catch {
    // Refused or gone: the firmware version just stays empty.
  }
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

// ---------- MIDI clock in ----------

let clockPulses: number[] = []
/**
 * The input the clock is taken from: the first one that sends it, until it has been silent for half a second. A device
 * that repeats its clock on two ports would otherwise have every pulse counted twice.
 */
let clockInput: string | null = null
/** When the clock input last sent a pulse or a transport message (`performance.now`). */
let clockSeen = -Infinity
/** Following: the song position of the next pulse, in pulses; null while the followed transport is stopped. */
let followPulse: number | null = null
/** Following: where Continue starts, in beats (the last Song Position, or where Stop left the transport). */
let followCue = 0

/** Whether a clock or transport message from this input is the one to take. */
function fromClockInput(portId: string): boolean {
  const now = performance.now()
  if (clockInput === null || now - clockSeen > 500) {
    clockPulses = []
    clockInput = portId
  }
  if (clockInput !== portId) return false
  clockSeen = now
  return true
}

/**
 * A clock pulse. Internal: shows the device tempo when it sends MIDI clock, skipped while the app is the clock source.
 * Follow: sets the tempo, and keeps the playing transport on the pulses.
 */
function clockPulse(portId: string) {
  const state = get()
  const following = state.clockSource === 'follow'
  if (!following && state.clockOut) return
  if (!fromClockInput(portId)) return
  // Pulses from before a pause would read as a slower tempo.
  if (performance.now() - (clockPulses[clockPulses.length - 1] ?? -Infinity) > 500) clockPulses = []
  clockPulses.push(performance.now())
  if (clockPulses.length > 49) clockPulses.shift()
  if (!following) {
    if (clockPulses.length % 24 !== 1) return
    const bpm = clockBpm(clockPulses)
    if (bpm && Math.abs(bpm - get().bpm) >= 1) setBpm(bpm)
    return
  }
  const measured = pulseTempo(clockPulses)
  const tempo = measured === null ? null : nextTempo(state.bpm, measured)
  if (tempo !== null) setBpm(tempo)
  if (followPulse === null || !get().playing) return
  const pulse = followPulse++
  if (pulse % PULSES_PER_BEAT !== 0) return
  // Once a beat: this pulse's beat is due START_LEAD from now, the lead the transport started with.
  const now = audioTime()
  const shift = phaseShift(beatAt(now + START_LEAD) - pulse / PULSES_PER_BEAT)
  transport.t0 += shift * secondsPerBeat()
  if (shift !== 0 && Math.abs(shift) >= 0.25) {
    // A jump: the scheduler carries on from where the transport is now, and the step runs start again on its grid.
    transport.scheduledBeat = beatAt(now)
    arpRun = repeatRun = null
  }
}

/** Start, Continue, Stop and Song Position from the followed clock. With the internal clock they change nothing. */
function followTransport(kind: 'start' | 'continue' | 'stop' | 'position', portId: string, sixteenths = 0) {
  if (get().clockSource !== 'follow' || !fromClockInput(portId)) return
  const playing = get().playing
  if (kind === 'start') {
    followCue = 0
    play(false, 0)
    followPulse = 0
  } else if (kind === 'continue') {
    if (playing) return
    play(false, followCue)
    followPulse = Math.round(followCue * PULSES_PER_BEAT)
  } else if (kind === 'stop') {
    const cue = followPulse !== null ? followPulse / PULSES_PER_BEAT : followCue
    if (playing) stop()
    followCue = cue
    followPulse = null
  } else {
    followCue = sixteenths / 4
    // Sent while playing it moves the transport: the next beat's phase check jumps to it.
    if (followPulse !== null) followPulse = sixteenths * (PULSES_PER_BEAT / 4)
  }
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
  const identity = parseIdentityReply(data)
  if (identity) return identity.manufacturer === 0x47 ? set({ firmware: identityVersion(identity) }) : undefined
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

/** The kits the encoder steps through with SHIFT: the app's own, then the plugins, as the library setting shows them. */
const kitChoices = (state: State) => soundChoices(state.library, [...KITS.map((kit) => kit.id), ...userSoundIds(state, true)], state.plugins)

/** The player's own kits, or instruments, from the sound folder: they belong to the app's own library. */
const userSoundIds = (state: State, kits: boolean) =>
  state.userSounds.filter((sound) => (sound.kind === 'kit') === kits).map((sound) => userSound(sound.id))

const kitName = (kit: string, state: State) => (isPluginSound(kit) ? soundName(kit, state.plugins) : kitById(kit).name)

/** The choice `delta` steps away from `current`, wrapping; from a sound not in the list, the first or the last. */
function nextChoice(choices: readonly string[], current: string, delta: number): string | null {
  if (!choices.length) return null
  const index = choices.indexOf(current)
  return index < 0 ? choices[delta > 0 ? 0 : choices.length - 1] : choices[(index + Math.sign(delta) + choices.length) % choices.length]
}

function browseSound(delta: number) {
  const state = get()
  if (state.view === 'groove') {
    // In Groove the encoder picks the track; with SHIFT it changes the Groove kit.
    if (deviceShift) {
      const kit = nextChoice(kitChoices(state), state.groove.kit, delta)
      if (!kit) return
      setGrooveKit(kit)
      return set({ lcd: { big: kitName(kit, state), sub: 'Groove' } })
    }
    const count = state.groove.tracks.length
    return selectGrooveTrack((state.grooveTrack + Math.sign(delta) + count) % count)
  }
  if (deviceShift) {
    const drums = drumTrack(state)
    const kit = nextChoice(kitChoices(state), drums.sound, delta)
    if (!kit) return
    selectSound(drums.id, kit)
    return set({ lcd: { big: kitName(kit, state), sub: 'Pads' } })
  }
  const track = armedTrack(state)
  const sound = nextChoice(soundChoices(state.library, [...INSTRUMENTS.map((instrument) => instrument.id), ...userSoundIds(state, false)], state.plugins), track.sound, delta)
  if (!sound) return
  selectSound(track.id, sound)
  set({ lcd: { big: soundName(sound, state.plugins), sub: '' } })
}

function armNextLayer() {
  const state = get()
  const layers = state.tracks.filter((track) => track.kind === 'keys')
  const next = layers[(layers.findIndex((track) => track.id === state.armed) + 1) % layers.length]
  set({ armed: next.id, lcd: { big: soundName(next.sound, state.plugins), sub: '' } })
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
  if (event.type === 'clock') return clockPulse(portId)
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
      return padPressure(resolved.index, resolved.value / 127)
    case 'knob':
      // Relative knobs report how fast they turn; a slow turn is fine control, a fast one sweeps.
      return setKnob(resolved.index, resolved.relative ? knobPosition(resolved.index) + resolved.value * 0.012 : resolved.value / 127)
    case 'action':
      return runAction((deviceShift && SHIFTED[resolved.id]) || resolved.id)
    case 'shift':
      deviceShift = resolved.on
      return set({ shift: resolved.on })
    case 'encoder':
      return browseSound(resolved.delta)
    case 'encoderPush':
      // In Groove the push turns the page of steps; with SHIFT it moves to the next part.
      if (state.view === 'groove') return deviceShift ? nextGroovePart(1) : setGroovePage(1)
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
      return applyWheel()
    case 'sustain':
      set({ sustain: resolved.on })
      return audio().setSustain(resolved.on)
    case 'program':
      return selectSound(state.armed, INSTRUMENTS[resolved.program % INSTRUMENTS.length].id)
    case 'transport':
      return resolved.kind === 'clock' ? undefined : followTransport(resolved.kind, portId)
    case 'position':
      return followTransport('position', portId, resolved.sixteenths)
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

/**
 * A project file holds the loop, the Groove song and each channel's plugin state, read fresh from the plugins. Its
 * `kind` is the view it was saved from, where it opens again.
 */
export async function saveSong() {
  await capturePluginStates()
  const state = get()
  const kind: SongKind = state.view === 'groove' ? 'groove' : 'loop'
  const song = {
    format: 'compas-song',
    version: 2,
    kind,
    ...Object.fromEntries(SONG_KEYS.map((key) => [key, state[key]])),
    groove: state.groove,
    pluginStates: state.pluginStates,
  }
  download(new Blob([JSON.stringify(song)], { type: 'application/json' }), `${kind}${SONG_EXTENSION}`)
}

/**
 * Files saved before the Groove song was written have none: they leave the current one as it is. A file opens in
 * the view it was saved from; one saved before files said so stays in the view open now.
 */
export async function openSong(file: File): Promise<boolean> {
  try {
    const raw: unknown = JSON.parse(await file.text())
    const validated = validateSong(raw)
    if (!validated) return false
    // A song without states (saved before they were, or with no plugin) opens every plugin on its default sound.
    const pluginStates = validPluginStates((raw as { pluginStates?: unknown }).pluginStates)
    stop()
    pushUndo()
    const { bpm, groove, kind, ...rest } = validated
    const state = get()
    const opened = groove && withDrumKnobs(groove, (rest.knobs ?? state.knobs)[PADS_VOLUME_KNOB])
    const pattern = opened ? { groove: opened, ...grooveCursor(opened, state.grooveTrack, 0), grooveStep: null, grooveSoloId: null } : {}
    const view = kind === 'groove' ? { view: 'groove' as const, showGroove: true } : kind === 'loop' ? { view: 'play' as const } : {}
    set({ ...rest, ...pattern, ...view, pluginStates, soloTrackId: null, presetId: null, editing: false })
    reopenPlugins()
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

/**
 * Renders the Groove song, or only the part being edited, and saves it as a WAV file. Nothing plays: the built-in
 * sounds render in an `OfflineAudioContext`, and each track on a plugin is rendered first by a separate instance of
 * that plugin, opened from its current state, then mixed in on its own channel. Resolves with the names of tracks
 * left out because their plugin did not open, or null when the export failed.
 */
export async function exportGrooveWav(mode: State['grooveMode']): Promise<string[] | null> {
  stop()
  await capturePluginStates()
  const state = get()
  const groove = state.groove
  const beat = 60 / state.bpm
  const stepSeconds = beat / 4
  const steps = mode === 'song' ? songSteps(groove) : partLength(groove)
  const rate = 44100
  const lead = 0.05
  const seconds = lead + steps * stepSeconds + 2.5
  const frames = Math.ceil(seconds * rate)
  await loadBanks(banksInUse(state))
  const offline = new OfflineAudioContext(2, frames, rate)
  const renderer = new Engine(offline)
  // Each part plays with its own knobs: the mix moves where it starts, before its notes are scheduled.
  const changes = partChanges(groove, 0, steps, mode)
  applyMix(renderer, state, changes[0]?.part ?? groove.part)
  for (const [index, buffer] of sampleBuffers) renderer.setSample(index, buffer)
  // Plugin channel -> the notes its offline instance plays.
  const plugged = new Map<string, { sound: string; name: string; notes: OfflineNote[] }>()
  const pluginNote = (channelId: string, sound: string, name: string, pitch: number, velocity: number, at: number, length: number) => {
    const entry = plugged.get(channelId) ?? { sound, name, notes: [] }
    entry.notes.push({ frame: at * rate, on: true, pitch, velocity }, { frame: (at + length) * rate, on: false, pitch, velocity: 0 })
    plugged.set(channelId, entry)
  }
  // The lanes play as they do live: the same samples, after each part's mix, and each note's shape before it.
  const lanes = sampleRunner(renderer, state, automationSamples(groove, 0, steps, mode, MIX_LEAD / stepSeconds), (at) => lead + at * stepSeconds)
  const moveMix = (until: number) => {
    while (changes.length && changes[0].step <= until) {
      const change = changes.shift()!
      applyGrooveMix(renderer, state, change.part, Math.max(0, lead + change.step * stepSeconds - MIX_LEAD), { step: 0, absolute: change.step })
    }
  }
  for (const event of grooveEvents(groove, 0, steps, mode, state.grooveSoloId)) {
    moveMix(event.step)
    lanes(event.at)
    shapeEvent(renderer, state, event, mode)
    const time = lead + event.at * stepSeconds
    const index = groove.tracks.indexOf(event.track)
    if (event.track.kind === 'drums') {
      // The player's own audio file on a pad wins over the kit, as it does live (`Engine.drum`).
      const point = { step: automationPosition(groove, event.step, mode).step + (event.at - event.step), absolute: event.at }
      const to = grooveDrumHit(state, event.track, event.notes[0], event.velocity, event.part, point)
      if (to.velocity <= 0) continue
      if (to.channel === GROOVE_DRUMS) pluginNote(GROOVE_DRUMS, groove.kit, soundName(groove.kit, state.plugins), drumNote(event.notes[0]), to.velocity, time, 0.2)
      else renderer.drum(to.channel, groove.kit, event.notes[0], to.velocity, time)
      continue
    }
    const length = event.gate * stepSeconds * 0.9
    for (const note of event.notes) {
      if (isPluginSound(event.track.sound)) pluginNote(grooveChannel(event.track), event.track.sound, grooveTrackName(state, index), note, event.velocity, time, length)
      else renderer.playNote(grooveChannel(event.track), event.track.sound, note, event.velocity, time, length)
    }
  }
  moveMix(Infinity)
  lanes(Infinity)
  const skipped: string[] = []
  try {
    // One at a time: each is its own instance in the host, next to the live ones.
    for (const [channelId, entry] of plugged) {
      const audio = await renderChannelOffline(channelId, entry.sound, rate, entry.notes, frames)
      if ('error' in audio) {
        skipped.push(entry.name)
        continue
      }
      const buffer = offline.createBuffer(2, frames, rate)
      buffer.copyToChannel(audio.left as Float32Array<ArrayBuffer>, 0)
      buffer.copyToChannel(audio.right as Float32Array<ArrayBuffer>, 1)
      const source = offline.createBufferSource()
      source.buffer = buffer
      source.connect(renderer.channelInput(channelId))
      source.start(0)
    }
    const name = mode === 'song' ? 'groove-song' : `groove-${groove.parts[groove.part].name.replace(/[^\w-]+/g, '_')}`
    download(encodeWav(await offline.startRendering()), `${name}.wav`)
    return skipped
  } catch {
    return null
  }
}

/** Renders the loop offline (faster than real time) and saves it as a WAV file. */
export async function exportWav(repeats = 2) {
  const state = get()
  const beat = 60 / state.bpm
  const length = loopBeats(state)
  const seconds = length * repeats * beat + 2.5
  // The export must not fall back to synthesized sounds for recordings that are still loading.
  await loadBanks(banksInUse(state))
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
