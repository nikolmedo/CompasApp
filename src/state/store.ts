import { create } from 'zustand'
import { DEFAULT_ARP, type ArpSettings, type Division } from '../core/arp'
import type { Tip } from '../core/coach'
import type { GridId, Track } from '../core/loop'
import { DEFAULT_MAPPING, MAPPING_VERSION, type LearnTarget, type Mapping, type PadMode, type PortRole } from '../core/mapping'
import type { ChordType, NonScale, ScaleId } from '../core/theory'
import type { UpdateState } from '../core/update'

export type Lang = 'es' | 'en'
export type Mode = 'beginner' | 'pro'
export type View = 'play' | 'learn' | 'setup'
export type Panel = 'coach' | 'arp' | 'song'

export const KNOBS = ['tone', 'resonance', 'attack', 'release', 'reverb', 'delay', 'keysVolume', 'padsVolume'] as const
export type KnobId = (typeof KNOBS)[number]
export const DEFAULT_KNOBS = [0.5, 0, 0, 0.5, 0.2, 0, 0.8, 0.8] as const

export type { LearnTarget }

export interface PortInfo {
  id: string
  name: string
  role: PortRole
}

export interface State {
  lang: Lang
  mode: Mode
  view: View
  panel: Panel

  key: number
  scale: ScaleId
  nonScale: NonScale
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
  /** When set, only this track sounds in the loop; null plays all unmuted tracks. */
  soloTrackId: string | null
  /** Id of the starter preset currently loaded, if any. */
  presetId: string | null
  sampleNames: Record<number, string>
  canUndo: boolean
  canRedo: boolean
  lastTakeOffsetMs: number | null
  /** Brief status banner (e.g. after clearing a track) with optional one-click Undo. */
  toast: { id: number; key: 'trackCleared' | 'loopCleared' | 'freshStarted'; undo: boolean } | null

  midiStatus: 'idle' | 'unsupported' | 'denied' | 'ready'
  inputs: PortInfo[]
  outputs: PortInfo[]
  portBusy: boolean
  mapping: Mapping
  /** Run MIDI input through the app's own scale, chord and arp (off by default: the MPK already does this). */
  processMidi: boolean
  clockOut: boolean
  /** Show transport, tempo and what is being played on the controller's own screen. */
  deviceDisplay: boolean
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
  lcd: { big: string; sub: string }
  tip: Tip
  lessonsDone: Record<string, boolean>
  lessonId: string | null
}

export type { UpdateState }

export const defaultTracks = (): Track[] => [
  { id: 'drums', kind: 'drums', sound: '808', volume: 0.9, muted: false, notes: [] },
  { id: 'keys1', kind: 'keys', sound: 'epiano', volume: 0.8, muted: false, notes: [] },
  { id: 'keys2', kind: 'keys', sound: 'subbass', volume: 0.8, muted: false, notes: [] },
  { id: 'keys3', kind: 'keys', sound: 'pluck', volume: 0.7, muted: false, notes: [] },
]

const initial: State = {
  lang: typeof navigator !== 'undefined' && navigator.language.startsWith('es') ? 'es' : 'en',
  mode: 'beginner',
  view: 'play',
  panel: 'coach',
  key: 0,
  scale: 'Maj',
  nonScale: 'Trans',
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
  playing: false,
  recording: false,
  editing: false,
  countingIn: false,
  metronome: true,
  quantize: '1/16',
  timingAssist: false,
  tracks: defaultTracks(),
  armed: 'keys1',
  soloTrackId: null,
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
  mapping: DEFAULT_MAPPING,
  processMidi: false,
  clockOut: false,
  deviceDisplay: true,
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
  'lang', 'mode', 'key', 'scale', 'nonScale', 'chordType', 'inversion', 'arp', 'repeatDivision', 'knobs', 'bpm', 'bars',
  'metronome', 'quantize', 'timingAssist', 'tracks', 'armed', 'mapping', 'processMidi', 'clockOut', 'deviceDisplay', 'keyMarks', 'lessonsDone',
  'checkUpdates', 'dismissedUpdate',
] as const satisfies readonly (keyof State)[]

const STORAGE_KEY = 'compas.v1'

function load(): Partial<State> {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<State>
    if (saved.mapping?.version !== MAPPING_VERSION) delete saved.mapping
    return Object.fromEntries(PERSISTED.filter((key) => saved[key] !== undefined).map((key) => [key, saved[key]]))
  } catch {
    return {}
  }
}

export const useStore = create<State>(() => ({ ...initial, ...(typeof localStorage !== 'undefined' ? load() : {}) }))

export const get = useStore.getState
export const set = useStore.setState

let saveTimer: ReturnType<typeof setTimeout> | undefined
useStore.subscribe((state, previous) => {
  if (!PERSISTED.some((key) => state[key] !== previous[key])) return
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(PERSISTED.map((key) => [key, state[key]]))))
    } catch {
      // Storage full or unavailable: the session keeps working, it just will not be restored.
    }
  }, 400)
})

export const loopBeats = (state: Pick<State, 'bars'>) => state.bars * 4
export const armedTrack = (state: State) => state.tracks.find((track) => track.id === state.armed) ?? state.tracks[1]
export const drumTrack = (state: State) => state.tracks[0]

export function updateTrack(id: string, patch: Partial<Track>) {
  set((state) => ({ tracks: state.tracks.map((track) => (track.id === id ? { ...track, ...patch } : track)) }))
}

