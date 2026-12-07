import { create } from 'zustand'
import { kitById, recommendedKnobs } from '../audio/sounds'
import { DEFAULT_ARP, validArp, type ArpSettings, type Division } from '../core/arp'
import type { Tip } from '../core/coach'
import { mapTrackKnobs, newGroove, partKnobs, partLength, PAGE_STEPS, validateGroove, type Groove, type GrooveTrack, type PlayMode } from '../core/groove'
import { MAX_BARS, validateLoop, type GridId, type LoopFields, type Track } from '../core/loop'
import type { UserSoundInfo } from '../audio/userSounds'
import { isClockOutTo, isClockSource, type ClockOutTo, type ClockSource } from '../core/clock'
import { isScreenTheme, type ScreenThemeId } from '../core/display'
import { isLibrary, isPluginSound, validPluginStates, type KnobParam, type Library, type PluginFailure, type PluginInfo, type PluginKnobs, type PluginStates } from '../core/plugins'
import { DEFAULT_MAPPING, MAPPING_VERSION, type LearnTarget, type Mapping, type PadMode, type PortRole } from '../core/mapping'
import { isKeyMap, type ChordType, type KeyMap, type NonScale, type ScaleId } from '../core/theory'
import type { UpdateState } from '../core/update'

export type Lang = 'es' | 'en'
export type Mode = 'beginner' | 'pro'
export type View = 'play' | 'groove' | 'learn' | 'setup'
export type Panel = 'coach' | 'arp' | 'samples'
const PANELS: readonly Panel[] = ['coach', 'arp', 'samples']

export const KNOBS = ['tone', 'resonance', 'attack', 'release', 'reverb', 'delay', 'keysVolume', 'padsVolume'] as const
export type KnobId = (typeof KNOBS)[number]
export const DEFAULT_KNOBS = [0.5, 0, 0, 0.5, 0.2, 0, 0.8, 0.8] as const

export type { LearnTarget }

export interface PortInfo {
  id: string
  name: string
  role: PortRole
}

export type PadPlay = 'drums' | 'chords' | 'steps'

export interface State {
  lang: Lang
  mode: Mode
  view: View
  panel: Panel
  /** Whether the side panel of Play and Groove (Guide, Arp, Samples) is open. Collapsed until the user opens it. */
  sidePanelOpen: boolean
  /** The same panel's state in Groove, kept apart so opening it in Play does not narrow the grid. */
  groovePanelOpen: boolean
  /** The Groove view's song: its parts and arrangement, its own data apart from the loop. */
  groove: Groove
  /** The Groove track the pads, knobs and keys work on. */
  grooveTrack: number
  /** Which 16 steps of the part being edited the pads and the grid show. */
  groovePage: number
  /** Play in Groove loops the part being edited, or plays the whole song. */
  grooveMode: PlayMode
  /** While playing, the page (and in Song mode the part) follows the playhead. */
  grooveFollow: boolean
  /** The synth step the keys write into, picked on screen or held on a pad. */
  grooveStep: number | null
  /** Optional tabs, both on unless turned off in Setup. */
  showGroove: boolean
  showLessons: boolean
  /** Which instruments the sound pickers offer: the app's own, installed VST3 plugins, or both in two tabs. */
  library: Library
  /** Installed VST3 instruments, as the main process last scanned them. Never persisted. */
  plugins: PluginInfo[]
  /** The extra folder searched for plugins; the main process keeps it. Null when none is chosen. */
  pluginFolder: string | null
  /** 'unavailable': outside the desktop app, or the plugin host is not installed. */
  pluginScan: 'idle' | 'scanning' | 'ready' | 'unavailable'
  /** The player's own sounds in the sound folder, as the main process last scanned it. Never persisted. */
  userSounds: UserSoundInfo[]
  /** The sound folder; the main process keeps it. Null when none is chosen. */
  soundFolder: string | null
  /** 'unavailable': outside the desktop app. 'truncated': the folder holds more than the scan reads. */
  soundScan: 'idle' | 'scanning' | 'ready' | 'truncated' | 'unavailable'
  /** Engine channels whose loaded plugin has its own window. */
  pluginEditors: string[]
  /** Channels whose plugin instance is open; one that should play a plugin and is missing here is still opening. */
  pluginsOpen: string[]
  /** Plugin sound -> why it last failed to open, until it opens or the user searches again. Never persisted. */
  pluginFailures: Record<string, PluginFailure>
  /** Each engine channel's plugin state, so a layer opens its plugin with the sound it was left with. */
  pluginStates: PluginStates
  /**
   * Each open plugin channel's selected program and the parameter on each knob, for the screen. Never persisted: the
   * values live in the plugin, and so in `pluginStates`.
   */
  pluginParams: Record<string, PluginKnobs>

  key: number
  scale: ScaleId
  nonScale: NonScale
  /** How keys meet the scale when the app owns it: snap to it, one white key per degree, or ignore it. */
  keyMap: KeyMap
  scaleOn: boolean
  chordOn: boolean
  chordType: ChordType
  inversion: number
  octave: number
  transpose: number
  arpOn: boolean
  latch: boolean
  freeze: boolean
  arp: ArpSettings
  noteRepeat: boolean
  repeatDivision: Division
  fullLevel: boolean
  shift: boolean
  /** 0 = bank A, 1 = bank B. */
  bank: number
  /** What the hardware pads send, as last reported by the device. */
  padMode: PadMode
  knobs: number[]
  bend: number
  mod: number
  sustain: boolean

  bpm: number
  bars: number
  /**
   * The first take of an empty project is running: the loop does not wrap yet and `bars`
   * grows with it. When the take ends, the bars it reached become the loop length.
   */
  openTake: boolean
  playing: boolean
  recording: boolean
  /** The loop lanes are enlarged and notes can be moved or deleted. */
  editing: boolean
  countingIn: boolean
  metronome: boolean
  quantize: GridId
  /** Beginner help: recorded notes land on the grid and get tidy lengths (see `placeNote`). */
  timingAssist: boolean
  tracks: Track[]
  /** Id of the keys track that live playing goes to. */
  armed: string
  /** Id of the pad layer the pads play and record on, when the loop has more than one. */
  armedPads: string
  /** When set, only this track sounds in the loop; null plays all unmuted tracks. */
  soloTrackId: string | null
  /** When set, only this Groove track sounds; ignored once the song has no track with this id. */
  grooveSoloId: string | null
  /** While recording in Groove, knob turns write automation lanes instead of the part's knobs. Never persisted. */
  grooveAutomation: boolean
  /**
   * The values knobs were last turned to while recording automation (`trackId:knob`), shown and turned from until the
   * recording ends: the part's own knobs stay where they were. Never persisted.
   */
  grooveLive: Record<string, number>
  /** Id of the starter preset currently loaded, if any. */
  presetId: string | null
  sampleNames: Record<number, string>
  canUndo: boolean
  canRedo: boolean
  lastTakeOffsetMs: number | null
  /** Brief status banner (e.g. after clearing a track) with optional one-click Undo. */
  toast: { id: number; key: 'trackCleared' | 'loopCleared' | 'freshStarted' | 'grooveFreshStarted'; undo: boolean } | null

  /** 'released': the player let go of the MPK with Disconnect. */
  midiStatus: 'idle' | 'unsupported' | 'denied' | 'ready' | 'released'
  inputs: PortInfo[]
  outputs: PortInfo[]
  portBusy: boolean
  /** The controller's firmware version from its identity reply; not persisted, empty until it answers. */
  firmware: string | null
  /** A port named OPEN MPK4 is connected (by name only; not verified on a device). Not persisted. */
  openMpk4: boolean
  mapping: Mapping
  /** Run MIDI input through the app's own scale, chord and arp (off by default: the MPK already does this). */
  processMidi: boolean
  clockOut: boolean
  /** `follow` takes the tempo and Start / Continue / Stop / Song Position from MIDI clock coming in, and sends none. */
  clockSource: ClockSource
  /** The outputs the clock and the MIDI metronome go to: the performance port (as always), the MPK's DIN port, or both. */
  clockOutTo: ClockOutTo
  /** Also play the metronome as MIDI notes on channel 10 (76 on the bar, 77 on the beats) to the clock outputs. */
  metronomeMidi: boolean
  /** Show transport, tempo and what is being played on the controller's own screen. */
  deviceDisplay: boolean
  /** Colours of what the app draws on the MPK screen. */
  screenTheme: ScreenThemeId
  /** Light each MPK pad with the colour of its drum sound, flashing when it plays. */
  padLights: boolean
  /** What the pads do: play drums, play the chords of the key, or edit the drum steps of one bar (lessons always get drums). */
  padPlay: PadPlay
  /** In step edit: the drum pad whose hits the steps show, and the bar (0-based) they show. */
  stepPad: number
  stepBar: number
  /** Note names and root marks on the on-screen keys (always hidden in Pro mode). */
  keyMarks: boolean
  learn: LearnTarget | null
  monitor: string[]
  /** Look for a newer release on GitHub at startup (desktop app only). */
  checkUpdates: boolean
  /** Version whose update banner was closed; it stays hidden until a newer one appears. */
  dismissedUpdate: string
  /** Empty outside the desktop app, which is how the UI knows update checks are possible. */
  appVersion: string
  update: UpdateState

  activeKeys: number[]
  activePads: number[]
  padPressure: number
  /** `label` names what `big` shows when the MPK's one headline row needs it, such as a plugin parameter. */
  lcd: { big: string; sub: string; label?: string }
  tip: Tip
  lessonsDone: Record<string, boolean>
  lessonId: string | null
}

export type { UpdateState }

/**
 * A track switched to another sound. A layer takes that sound's recommended knobs and keeps
 * its own volume knob; the pads only change kit (a kit carries its own reverb).
 */
export function withSound(track: Track, sound: string, shared: readonly number[] = DEFAULT_KNOBS): Track {
  if (track.kind === 'drums') return { ...track, sound }
  const volume = (track.knobs ?? shared)[KNOBS.indexOf('keysVolume')]
  return { ...track, sound, knobs: [...recommendedKnobs(sound), volume] }
}

/**
 * A Groove drum track's knobs before one is turned: neutral tone and envelope, no delay, the volume knob's default, and
 * the reverb that sends what the kit asks for (the send is the knob times 0.9, as on every channel).
 */
export const grooveDrumKnobs = (kit: string): number[] => [...DEFAULT_KNOBS.slice(0, 4), Math.min(1, (kitById(kit).reverb * 0.35) / 0.9), 0, DEFAULT_KNOBS[6]]

/** A Groove track's knobs before any is set: its sound's or kit's defaults. */
const grooveDefaultKnobs = (groove: Groove, track: GrooveTrack): number[] =>
  track.kind === 'drums' ? grooveDrumKnobs(groove.kit) : [...recommendedKnobs(track.sound), DEFAULT_KNOBS[6]]

/**
 * A Groove track's seven knobs in a part (by default the part being edited), tone to volume: that part's own, else its
 * sound's or kit's defaults. Never the loop's knobs.
 */
export function grooveKnobs(groove: Groove, track: GrooveTrack, part = groove.part): number[] {
  const index = groove.tracks.findIndex((t) => t.id === track.id)
  return partKnobs(groove, index, part) ?? grooveDefaultKnobs(groove, track)
}

/**
 * A Groove song saved when one knob, Pads vol, set every drum track: each drum track without knobs of its own in a part takes its
 * kit's, at that volume, so the song opens as loud as it was.
 */
export function withDrumKnobs(groove: Groove, padsVolume: number): Groove {
  const volume = KNOBS.indexOf('keysVolume')
  const knobs = grooveDrumKnobs(groove.kit).map((v, i) => (i === volume ? padsVolume : v))
  return groove.tracks.reduce((next, track, index) => (track.kind === 'drums' ? mapTrackKnobs(next, index, (current) => current ?? [...knobs]) : next), groove)
}

/** A new Groove pattern: the synth tracks start on the loop's default sounds with their recommended knobs, the drum tracks on the kit's. */
export function defaultGroove(): Groove {
  // Each new song rolls its step probabilities its own way; the seed is saved with it, so it keeps them.
  const groove = newGroove(['epiano', 'subbass', 'pluck'], '808', Math.floor(Math.random() * 2 ** 32))
  return groove.tracks.reduce((next, track, index) => mapTrackKnobs(next, index, () => grooveDefaultKnobs(groove, track)), groove)
}

export const defaultTracks = (): Track[] => [
  { id: 'drums', kind: 'drums', sound: '808', volume: 0.9, muted: false, notes: [] },
  withSound({ id: 'keys1', kind: 'keys', sound: '', volume: 0.8, muted: false, notes: [] }, 'epiano'),
  withSound({ id: 'keys2', kind: 'keys', sound: '', volume: 0.8, muted: false, notes: [] }, 'subbass'),
  withSound({ id: 'keys3', kind: 'keys', sound: '', volume: 0.7, muted: false, notes: [] }, 'pluck'),
]

const initial: State = {
  lang: typeof navigator !== 'undefined' && navigator.language.startsWith('es') ? 'es' : 'en',
  mode: 'beginner',
  view: 'play',
  panel: 'coach',
  sidePanelOpen: false,
  groovePanelOpen: false,
  groove: defaultGroove(),
  grooveTrack: 0,
  groovePage: 0,
  grooveMode: 'part',
  grooveFollow: true,
  grooveStep: null,
  showGroove: true,
  showLessons: true,
  library: 'both',
  plugins: [],
  pluginFolder: null,
  pluginScan: 'idle',
  userSounds: [],
  soundFolder: null,
  soundScan: 'idle',
  pluginEditors: [],
  pluginsOpen: [],
  pluginFailures: {},
  pluginStates: {},
  pluginParams: {},
  key: 0,
  scale: 'Maj',
  nonScale: 'Trans',
  keyMap: 'snap',
  scaleOn: false,
  chordOn: false,
  chordType: '1-3-5',
  inversion: 0,
  octave: 0,
  transpose: 0,
  arpOn: false,
  latch: false,
  freeze: false,
  arp: DEFAULT_ARP,
  noteRepeat: false,
  repeatDivision: '1/16',
  fullLevel: false,
  shift: false,
  bank: 0,
  padMode: 'Notes',
  knobs: [...DEFAULT_KNOBS],
  bend: 0,
  mod: 0,
  sustain: false,
  bpm: 96,
  bars: 2,
  openTake: false,
  playing: false,
  recording: false,
  editing: false,
  countingIn: false,
  metronome: true,
  quantize: '1/16',
  timingAssist: false,
  tracks: defaultTracks(),
  armed: 'keys1',
  armedPads: 'drums',
  soloTrackId: null,
  grooveSoloId: null,
  grooveAutomation: false,
  grooveLive: {},
  presetId: null,
  sampleNames: {},
  canUndo: false,
  canRedo: false,
  lastTakeOffsetMs: null,
  toast: null,
  midiStatus: 'idle',
  inputs: [],
  outputs: [],
  portBusy: false,
  firmware: null,
  openMpk4: false,
  mapping: DEFAULT_MAPPING,
  processMidi: false,
  clockOut: false,
  clockSource: 'internal',
  clockOutTo: 'performance',
  metronomeMidi: false,
  deviceDisplay: true,
  screenTheme: 'default',
  padLights: true,
  padPlay: 'drums',
  stepPad: 0,
  stepBar: 0,
  keyMarks: true,
  learn: null,
  monitor: [],
  checkUpdates: true,
  dismissedUpdate: '',
  appVersion: '',
  update: { status: 'idle' },
  activeKeys: [],
  activePads: [],
  padPressure: 0,
  lcd: { big: '', sub: '' },
  tip: { id: 'startHere', action: 'openLessons' },
  lessonsDone: {},
  lessonId: null,
}

/** What survives a restart: preferences, the mapping, lesson progress and the current loop. */
const PERSISTED = [
  'lang', 'mode', 'key', 'scale', 'nonScale', 'keyMap', 'chordType', 'inversion', 'arp', 'repeatDivision', 'knobs', 'bpm', 'bars',
  'metronome', 'quantize', 'timingAssist', 'tracks', 'armed', 'armedPads', 'mapping', 'processMidi', 'clockOut', 'clockSource', 'clockOutTo', 'metronomeMidi', 'deviceDisplay', 'screenTheme', 'padLights', 'padPlay', 'stepPad', 'keyMarks', 'lessonsDone',
  'checkUpdates', 'dismissedUpdate', 'groove', 'grooveTrack', 'grooveMode', 'grooveFollow', 'showGroove', 'showLessons', 'library', 'pluginStates',
  // Toggles only the app keeps. Scale, Chord and the octave are not here: the MPK reports them,
  // Scale and Chord as a toggle, so a saved value could start out of step with the device.
  'panel', 'sidePanelOpen', 'groovePanelOpen', 'arpOn', 'latch', 'noteRepeat', 'fullLevel', 'soloTrackId', 'grooveSoloId',
] as const satisfies readonly (keyof State)[]

/**
 * Everything persisted lives under this one key in the app's local storage, which Electron keeps in the
 * user data folder: it survives restarts and updates. Never rename it (that would lose every saved setting);
 * new fields just get their default when an older save lacks them.
 */
const STORAGE_KEY = 'compas.v1'
/**
 * When loading had to replace any part of the saved loop, or could not read the save at all, the save is copied
 * here as it was read, so the next save cannot destroy the only copy. A later rejection overwrites it; the app never reads it.
 */
const REJECTED_KEY = 'compas.v1.rejected'
/** The raw Groove pattern from before parts, kept once when it is first read in the new shape (`keepOldGroove`). */
const OLD_GROOVE_KEY = 'compas.v1.groove-before-parts'

/** The loop fields of the save, checked with the rules song files are opened with. */
const LOOP_KEYS = ['bpm', 'bars', 'tracks', 'armed', 'key', 'scale', 'knobs', 'quantize'] as const satisfies readonly (keyof State & keyof LoopFields)[]

/**
 * The loop as saved, each field checked on its own and each track too: a malformed track gives way to the default
 * track at its place and the others are kept. A track set that is still not a loop gives way to the default one,
 * and the armed layer is then checked against that, so a broken loop never costs the other settings.
 */
function loadLoop(saved: Record<string, unknown>): LoopFields {
  const loop = validateLoop(saved, initial.tracks)
  return loop.tracks ? loop : validateLoop({ ...saved, tracks: initial.tracks })
}

/** Whether two values read from JSON hold the same data, whatever the order of their keys. */
function sameData(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false
  const left = a as Record<string, unknown>
  const right = b as Record<string, unknown>
  const keys = Object.keys(left)
  return keys.length === Object.keys(right).length && keys.every((key) => Object.hasOwn(right, key) && sameData(left[key], right[key]))
}

function keepRejected(text: string) {
  try {
    localStorage.setItem(REJECTED_KEY, text)
  } catch {
    // Storage full: the save still loads, only the copy of what it replaced is missing.
  }
}

/**
 * A Groove pattern saved before parts existed is read as part A and saved back in the new shape, which older
 * versions of the app cannot read. Its raw copy is kept once under its own key, which the app never reads, so going
 * back to an older version can still recover it by hand.
 */
function keepOldGroove(groove: unknown) {
  if (!groove || typeof groove !== 'object' || 'parts' in groove) return
  try {
    if (localStorage.getItem(OLD_GROOVE_KEY) === null) localStorage.setItem(OLD_GROOVE_KEY, JSON.stringify(groove))
  } catch {
    // Storage full: the pattern still loads as part A, only the copy is missing.
  }
}

/** Where the Groove view points, kept only while it still points into the part being edited. */
export function grooveCursor(groove: Groove, track: unknown, page: unknown): Pick<State, 'grooveTrack' | 'groovePage'> {
  return {
    grooveTrack: typeof track === 'number' && groove.tracks[track] ? track : 0,
    groovePage: typeof page === 'number' && page >= 0 && page < partLength(groove) / PAGE_STEPS ? page : 0,
  }
}

function load(): Partial<State> {
  let text: string | null = null
  try {
    text = localStorage.getItem(STORAGE_KEY)
    if (text === null) return {}
    const raw: unknown = JSON.parse(text)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      keepRejected(text)
      return {}
    }
    const saved = raw as Partial<State>
    if (saved.mapping?.version !== MAPPING_VERSION) delete saved.mapping
    const fields = raw as Record<string, unknown>
    const loop = loadLoop(fields)
    // Compared before the loop below writes the checked values over the saved ones.
    if (LOOP_KEYS.some((key) => fields[key] !== undefined && !sameData(fields[key], loop[key]))) keepRejected(text)
    for (const key of LOOP_KEYS) {
      if (loop[key] === undefined) delete saved[key]
      else Object.assign(saved, { [key]: loop[key] })
    }
    if (saved.groove !== undefined) {
      keepOldGroove(saved.groove)
      const groove = validateGroove(saved.groove)
      const padsVolume = saved.knobs?.[KNOBS.indexOf('padsVolume')] ?? DEFAULT_KNOBS[KNOBS.indexOf('padsVolume')]
      if (groove) saved.groove = withDrumKnobs(groove, padsVolume)
      else delete saved.groove
    }
    Object.assign(saved, grooveCursor(saved.groove ?? initial.groove, saved.grooveTrack, saved.groovePage))
    if (saved.grooveMode !== 'part' && saved.grooveMode !== 'song') delete saved.grooveMode
    if (typeof saved.grooveFollow !== 'boolean') delete saved.grooveFollow
    if (saved.screenTheme !== undefined && !isScreenTheme(saved.screenTheme)) delete saved.screenTheme
    if (saved.keyMap !== undefined && !isKeyMap(saved.keyMap)) delete saved.keyMap
    if (saved.clockSource !== undefined && !isClockSource(saved.clockSource)) delete saved.clockSource
    if (saved.clockOutTo !== undefined && !isClockOutTo(saved.clockOutTo)) delete saved.clockOutTo
    if (saved.metronomeMidi !== undefined && typeof saved.metronomeMidi !== 'boolean') delete saved.metronomeMidi
    if (saved.library !== undefined && !isLibrary(saved.library)) delete saved.library
    if (saved.panel !== undefined && !PANELS.includes(saved.panel)) delete saved.panel
    if (saved.pluginStates !== undefined) saved.pluginStates = validPluginStates(saved.pluginStates)
    if (saved.arp !== undefined) saved.arp = validArp(saved.arp)
    if (typeof saved.armedPads !== 'string') delete saved.armedPads
    if (saved.grooveSoloId !== undefined && typeof saved.grooveSoloId !== 'string') delete saved.grooveSoloId
    if (saved.soloTrackId && !(saved.tracks ?? initial.tracks).some((track) => track.id === saved.soloTrackId)) delete saved.soloTrackId
    return Object.fromEntries(PERSISTED.filter((key) => saved[key] !== undefined).map((key) => [key, saved[key]]))
  } catch {
    if (text !== null) keepRejected(text)
    return {}
  }
}

export const useStore = create<State>(() => ({ ...initial, ...(typeof localStorage !== 'undefined' ? load() : {}) }))

export const get = useStore.getState
export const set = useStore.setState

let saveTimer: ReturnType<typeof setTimeout> | undefined
function save() {
  saveTimer = undefined
  const state = get()
  const write = (fields: Partial<State>) => localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...Object.fromEntries(PERSISTED.map((key) => [key, state[key]])), ...fields }))
  try {
    write({})
  } catch {
    // Plugin states can be large: when they do not fit, the loop and settings are saved without them.
    try {
      write({ pluginStates: {} })
    } catch {
      // Storage full or unavailable: the session keeps working, it just will not be restored.
    }
  }
}
useStore.subscribe((state, previous) => {
  if (!PERSISTED.some((key) => state[key] !== previous[key])) return
  clearTimeout(saveTimer)
  saveTimer = setTimeout(save, 400)
})

/** Writes a save still waiting out the debounce, so a change made just before the window closes is kept. */
function flushSave() {
  if (saveTimer === undefined) return
  clearTimeout(saveTimer)
  save()
}
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flushSave)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushSave()
  })
}

export const loopBeats = (state: Pick<State, 'bars' | 'openTake'>) => (state.openTake ? MAX_BARS : state.bars) * 4
/** The keys layer the keys play: the armed one, else the first. A loop always has one. */
export const armedTrack = (state: Pick<State, 'tracks' | 'armed'>): Track =>
  state.tracks.find((track) => track.id === state.armed && track.kind === 'keys') ?? state.tracks.find((track) => track.kind === 'keys')!
/** The pad layer the pads play: the armed one, else the first. A loop always has one. */
export const drumTrack = (state: Pick<State, 'tracks' | 'armedPads'>): Track =>
  state.tracks.find((track) => track.id === state.armedPads && track.kind === 'drums') ?? state.tracks.find((track) => track.kind === 'drums')!

/** The tabs the header shows: Groove and Learn can be turned off in Setup. */
export const visibleViews = (state: Pick<State, 'showGroove' | 'showLessons'>): View[] =>
  (['play', 'groove', 'learn', 'setup'] as const).filter((view) => (view === 'groove' ? state.showGroove : view === 'learn' ? state.showLessons : true))

/**
 * The tabs of the side panel, the same panel in Play and Groove. Guided mode leads with the Guide, Pro with the tools.
 * Play's Guide is the coach, which goes away with Learn, whose lessons it points to; Groove's is a short how-to, always
 * there. The arpeggiator is Play's only: Groove's keys do not go through it. Pad samples play in both views.
 */
export const sidePanels = (state: Pick<State, 'view' | 'mode' | 'showLessons'>): Panel[] => {
  const pro = state.mode === 'pro'
  const tools: Panel[] = [...(state.view === 'groove' ? [] : ['arp' as const]), ...(pro ? ['samples' as const] : [])]
  const guide = state.view === 'groove' || state.showLessons
  if (!guide) return tools
  return pro ? [...tools, 'coach'] : ['coach', ...tools]
}

/** Turns an optional tab on or off; leaving the tab that disappears goes back to Play. */
export function setTabShown(tab: 'groove' | 'learn', shown: boolean) {
  set((state) => ({
    ...(tab === 'groove' ? { showGroove: shown } : { showLessons: shown }),
    view: !shown && state.view === tab ? 'play' : state.view,
  }))
}

/** Index of the pad volume knob, the only knob shared by the whole loop. */
export const PADS_VOLUME_KNOB = KNOBS.indexOf('padsVolume')

/** A layer's knobs: its own once one was turned on it, the loop's shared values before that. */
export const layerKnobs = (state: Pick<State, 'knobs'>, track: Track): number[] => track.knobs ?? state.knobs.slice(0, PADS_VOLUME_KNOB)

/** The Groove track the keys play: the selected one when it is a synth, else the first synth. */
export function grooveSynthIndex(state: Pick<State, 'groove' | 'grooveTrack'>): number {
  const tracks = state.groove.tracks
  return tracks[state.grooveTrack]?.kind === 'synth' ? state.grooveTrack : tracks.findIndex((track) => track.kind === 'synth')
}

/** The Groove track the knobs act on: the selected one, drums or synth, each with knobs of its own. */
export const grooveKnobIndex = (state: Pick<State, 'groove' | 'grooveTrack'>): number => (state.groove.tracks[state.grooveTrack] ? state.grooveTrack : grooveSynthIndex(state))

/**
 * The engine channel the knobs (all but the pad volume) act on: the armed layer, or in Groove the selected track. A drum
 * track on a plugin kit maps its knobs onto the kit's one instance, shared by the drum tracks.
 */
function knobChannel(state: State): { channelId: string; sound: string } | null {
  if (state.view === 'groove') {
    const track = state.groove.tracks[grooveKnobIndex(state)]
    if (!track) return null
    return track.kind === 'drums' ? { channelId: 'groove:drums', sound: state.groove.kit } : { channelId: `groove:${track.id}`, sound: track.sound }
  }
  const track = armedTrack(state)
  return { channelId: track.id, sound: track.sound }
}

/** The plugin parameter a knob drives on the layer the knobs act on, when that layer plays a plugin that maps it. */
export function pluginKnob(state: State, index: number): { channelId: string; param: KnobParam } | null {
  if (index === PADS_VOLUME_KNOB) return null
  const target = knobChannel(state)
  if (!target || !isPluginSound(target.sound)) return null
  const param = state.pluginParams[target.channelId]?.knobs[index]
  return param ? { channelId: target.channelId, param } : null
}

/** In Groove the pad volume knob turns the selected track's volume: Groove has no volume shared by its tracks. */
export const grooveKnob = (index: number) => (index === PADS_VOLUME_KNOB ? KNOBS.indexOf('keysVolume') : index)

/** What a knob shows: the armed layer's value (in Groove, the selected track's), its plugin parameter's, or the shared pad volume. */
export function knobValue(state: State, index: number): number {
  if (state.view === 'groove') {
    const plugin = pluginKnob(state, index)
    if (plugin) return plugin.param.value
    const track = state.groove.tracks[grooveKnobIndex(state)]
    if (!track) return DEFAULT_KNOBS[index]
    return state.grooveLive[`${track.id}:${grooveKnob(index)}`] ?? grooveKnobs(state.groove, track)[grooveKnob(index)]
  }
  if (index === PADS_VOLUME_KNOB) return state.knobs[index]
  const plugin = pluginKnob(state, index)
  if (plugin) return plugin.param.value
  return layerKnobs(state, armedTrack(state))[index]
}

export function updateTrack(id: string, patch: Partial<Track>) {
  set((state) => ({ tracks: state.tracks.map((track) => (track.id === id ? { ...track, ...patch } : track)) }))
}

