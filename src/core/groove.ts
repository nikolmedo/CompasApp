/**
 * The Groove view's patterns: a step sequencer with its own data, apart from the loop.
 * Four drum tracks each play one pad of the Groove kit; three synth tracks play an
 * instrument. A step is a sixteenth note.
 */

/** Steps stored per track. The pattern's length decides how many of them play. */
export const GROOVE_STEPS = 32
export const GROOVE_LENGTHS = [16, 32] as const
export type GrooveLength = (typeof GROOVE_LENGTHS)[number]
/** Steps the 16 pads show at a time. */
export const PAGE_STEPS = 16
/** The drum pads the four drum tracks start on: kick, snare, closed hat and clap. */
const START_PADS = [0, 1, 2, 4]
const LAYER_KNOB_COUNT = 7

export interface GrooveStep {
  /** Synth notes, sorted. Empty for a drum hit. */
  notes: number[]
  velocity: number
  /** How many steps the notes last. */
  gate: number
}

export interface GrooveTrack {
  id: string
  kind: 'drums' | 'synth'
  /** Drum tracks: the pad of the Groove kit they play (0-15). */
  pad: number
  /** Synth tracks: the instrument id. */
  sound: string
  muted: boolean
  /** Synth tracks: brightness to volume, in knob order, like a loop layer's. */
  knobs?: number[]
  steps: (GrooveStep | null)[]
}

export interface Groove {
  length: GrooveLength
  /** Kit for all four drum tracks. */
  kit: string
  tracks: GrooveTrack[]
}

const emptySteps = (): (GrooveStep | null)[] => Array.from({ length: GROOVE_STEPS }, () => null)

export function newGroove(synthSounds: string[], kit = '808'): Groove {
  return {
    length: 16,
    kit,
    tracks: [
      ...START_PADS.map((pad, i): GrooveTrack => ({ id: `drum${i + 1}`, kind: 'drums', pad, sound: '', muted: false, steps: emptySteps() })),
      ...synthSounds.map((sound, i): GrooveTrack => ({ id: `synth${i + 1}`, kind: 'synth', pad: 0, sound, muted: false, steps: emptySteps() })),
    ],
  }
}

export function patchTrack(groove: Groove, index: number, patch: Partial<GrooveTrack>): Groove {
  return { ...groove, tracks: groove.tracks.map((track, i) => (i === index ? { ...track, ...patch } : track)) }
}

function setStep(groove: Groove, index: number, step: number, value: GrooveStep | null): Groove {
  const track = groove.tracks[index]
  if (!track || step < 0 || step >= GROOVE_STEPS) return groove
  return patchTrack(groove, index, { steps: track.steps.map((current, i) => (i === step ? value : current)) })
}

/** Adds a drum hit, or removes the one already there. */
export function toggleHit(groove: Groove, index: number, step: number, velocity = 0.8): Groove {
  const on = groove.tracks[index]?.steps[step]
  return setStep(groove, index, step, on ? null : { notes: [], velocity, gate: 1 })
}

/** Puts a note or a chord on a synth step; no notes clears the step. */
export function setStepNotes(groove: Groove, index: number, step: number, notes: number[], velocity = 0.8, gate = 1): Groove {
  const sorted = [...new Set(notes)].sort((a, b) => a - b)
  return setStep(groove, index, step, sorted.length ? { notes: sorted, velocity, gate } : null)
}

export const clearStep = (groove: Groove, index: number, step: number) => setStep(groove, index, step, null)

/** Which of one page's 16 steps of a track hold something: what the pads show. */
export function pageSteps(groove: Groove, index: number, page: number): boolean[] {
  const track = groove.tracks[index]
  return Array.from({ length: PAGE_STEPS }, (_, i) => Boolean(track?.steps[page * PAGE_STEPS + i]))
}

export interface GrooveEvent {
  track: GrooveTrack
  /** Absolute sixteenth since playback started. */
  step: number
  /** Synth notes, or the pad a drum track plays. */
  notes: number[]
  velocity: number
  gate: number
}

/** The events of the absolute sixteenths in [from, to), with the pattern repeating every `length` steps. */
export function grooveEvents(groove: Groove, from: number, to: number): GrooveEvent[] {
  const out: GrooveEvent[] = []
  for (let step = Math.max(0, Math.ceil(from)); step < to; step++) {
    const index = step % groove.length
    for (const track of groove.tracks) {
      const cell = track.steps[index]
      if (!cell || track.muted) continue
      out.push({ track, step, notes: track.kind === 'drums' ? [track.pad] : cell.notes, velocity: cell.velocity, gate: cell.gate })
    }
  }
  return out
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

function validStep(raw: unknown, drums: boolean): GrooveStep | null {
  if (!raw || typeof raw !== 'object') return null
  const step = raw as Record<string, unknown>
  const notes = drums || !Array.isArray(step.notes) ? [] : [...new Set(step.notes.filter(finite).map((n) => Math.round(clamp(n, 0, 127))))].sort((a, b) => a - b)
  if (!drums && notes.length === 0) return null
  return {
    notes,
    velocity: finite(step.velocity) ? clamp(step.velocity, 0.01, 1) : 0.8,
    gate: finite(step.gate) ? Math.round(clamp(step.gate, 1, GROOVE_STEPS)) : 1,
  }
}

/** Checks a saved groove: null when its shape is wrong, otherwise a copy with out-of-range values brought back in. */
export function validateGroove(raw: unknown): Groove | null {
  if (!raw || typeof raw !== 'object') return null
  const groove = raw as Record<string, unknown>
  if (typeof groove.kit !== 'string' || !Array.isArray(groove.tracks) || groove.tracks.length === 0) return null
  const tracks: GrooveTrack[] = []
  for (const item of groove.tracks) {
    if (!item || typeof item !== 'object') return null
    const t = item as Record<string, unknown>
    if (typeof t.id !== 'string' || (t.kind !== 'drums' && t.kind !== 'synth') || typeof t.sound !== 'string') return null
    const drums = t.kind === 'drums'
    const steps = emptySteps().map((_, i) => (Array.isArray(t.steps) ? validStep(t.steps[i], drums) : null))
    const track: GrooveTrack = {
      id: t.id,
      kind: t.kind,
      pad: finite(t.pad) ? Math.round(clamp(t.pad, 0, 15)) : 0,
      sound: t.sound,
      muted: Boolean(t.muted),
      steps,
    }
    if (Array.isArray(t.knobs) && t.knobs.length === LAYER_KNOB_COUNT && t.knobs.every(finite)) track.knobs = t.knobs.map((v) => clamp(v, 0, 1))
    tracks.push(track)
  }
  const length = GROOVE_LENGTHS.find((option) => option === groove.length) ?? 16
  return { length, kit: groove.kit, tracks }
}
