import { copyAutomation, dropTrackLanes, MAX_SONG_POINTS, automationPoints, validAutomation, type PartAutomation } from './automation'
import { validMidiOut, type MidiOut } from './midiOut'
import { isWheelMode, type WheelMode } from './wheelFx'

/**
 * The Groove view's song: a step sequencer with its own data, apart from the loop.
 * Drum tracks each play one pad of the Groove kit (a new song starts with four); synth tracks
 * play an instrument (it starts with three). Tracks of either kind can be added and removed, as
 * long as one of each stays. A step is a sixteenth note.
 *
 * The song is made of parts (a verse, a chorus), each with its own steps and length, and an
 * arrangement: the parts in the order they play, each repeated some times. The tracks, their
 * sounds and mute belong to the whole song: plugin instances and their states are kept per track
 * channel, so a part never changes which instrument a track plays. Each part keeps its own knobs
 * per track (volume, tone, sends...), so a part can bring one track forward: a new part starts from
 * a copy of the current one's, and sync copies them to every part on request.
 */

import { stepStart } from './arp'
import { accented, DEFAULT_SEED, MAX_RATCHET, neverTies, ratchetHits, stepPlays } from './grooveSteps'

/** Steps stored per track in each part. The part's length decides how many of them play. */
export const GROOVE_STEPS = 64
export const GROOVE_LENGTHS = [16, 32, 64] as const
export type GrooveLength = (typeof GROOVE_LENGTHS)[number]
/** Steps the 16 pads show at a time. */
export const PAGE_STEPS = 16
export const MAX_PARTS = 8
/** Tracks a song may hold, drums and synths together. Each synth track on a plugin is one instance of the helper's 32. */
export const MAX_GROOVE_TRACKS = 16
/** Slots the arrangement may hold, and how often one slot may repeat its part. */
export const MAX_SLOTS = 64
export const MAX_REPEATS = 16
const MAX_NAME = 16
/** The drum pads a new song's four drum tracks start on: kick, snare, closed hat and clap. */
const START_PADS = [0, 1, 2, 4]
const LAYER_KNOB_COUNT = 7


export interface GrooveStep {
  /** Synth notes, sorted. Empty for a drum hit. */
  notes: number[]
  velocity: number
  /** How many steps the notes last. */
  gate: number
  /**
   * Plays its notes again even where the step before it ends on the same note. Without it, a note that repeats on
   * consecutive steps is held across them.
   */
  split?: boolean
  /** Chance it plays on a pass, 0-100; absent means 100. Rolled per pass from the song's `seed` (`stepPlays`). */
  probability?: number
  /** Equal hits the step is split into within its gate, 2-4; absent means one. */
  ratchet?: number
  /** Plays louder (`ACCENT_BOOST`). */
  accent?: boolean
}

/** The options a step may carry besides its notes; a value equal to the default is not stored. */
export type StepOptions = Pick<GrooveStep, 'probability' | 'ratchet' | 'accent'>

export interface GrooveTrack {
  id: string
  kind: 'drums' | 'synth'
  /** Drum tracks: the pad of the Groove kit they play (0-15). */
  pad: number
  /** Synth tracks: the instrument id. */
  sound: string
  muted: boolean
  /** Synth tracks: what the mod wheel does for notes played live on it; absent is `mod`. */
  wheel?: WheelMode
  /** Swing of this track, 51-75 (as the arpeggiator's: 66 is a triplet feel); absent plays straight. */
  swing?: number
  /** Steps this track loops on inside every part, 1-63; absent, or longer than the part, plays the part's length (`trackLength`). */
  length?: number
  /** Also (or only) sends this track's notes to an external MIDI output; absent sends nothing. */
  midiOut?: MidiOut
}

export interface GroovePart {
  name: string
  length: GrooveLength
  /** One row of `GROOVE_STEPS` per track, in the tracks' order. */
  steps: (GrooveStep | null)[][]
  /**
   * One entry per track, in the tracks' order: its seven knobs in this part, tone to volume, like a loop layer's.
   * Null until set: the sound's or kit's defaults.
   */
  knobs: (number[] | null)[]
  /** Knob lanes recorded in this part, by track id (`core/automation.ts`). Absent when there are none. */
  automation?: PartAutomation
}

export interface SongSlot {
  /** Index into the parts. */
  part: number
  repeats: number
}

export interface Groove {
  /** Kit for every drum track. */
  kit: string
  tracks: GrooveTrack[]
  parts: GroovePart[]
  /** The part being edited, and the one Part mode plays. */
  part: number
  /** The arrangement Song mode plays, then starts over. Never empty. */
  song: SongSlot[]
  /** Seeds every step's probability roll, so a song plays the same passes live, in the export and after a reload. */
  seed: number
}

/** Part loops the part being edited; Song walks the arrangement. */
export type PlayMode = 'part' | 'song'

const emptySteps = (): (GrooveStep | null)[] => Array.from({ length: GROOVE_STEPS }, () => null)
const emptyRows = (tracks: number) => Array.from({ length: tracks }, emptySteps)
const noKnobs = (tracks: number): null[] => Array.from({ length: tracks }, () => null)
const copyKnobs = (knobs: (number[] | null)[]) => knobs.map((values) => (values ? [...values] : null))
/** A, B, C...: the first letter no part is named yet. */
const freeName = (parts: GroovePart[]) => 'ABCDEFGH'.split('').find((letter) => !parts.some((part) => part.name === letter)) ?? String(parts.length + 1)

export function newGroove(synthSounds: string[], kit = '808', seed = DEFAULT_SEED): Groove {
  const tracks = [
    ...START_PADS.map((pad, i): GrooveTrack => ({ id: `drum${i + 1}`, kind: 'drums', pad, sound: '', muted: false })),
    ...synthSounds.map((sound, i): GrooveTrack => ({ id: `synth${i + 1}`, kind: 'synth', pad: 0, sound, muted: false })),
  ]
  return { kit, tracks, parts: [{ name: 'A', length: 16, steps: emptyRows(tracks.length), knobs: noKnobs(tracks.length) }], part: 0, song: [{ part: 0, repeats: 1 }], seed }
}

export const currentPart = (groove: Groove): GroovePart => groove.parts[groove.part]
export const partLength = (groove: Groove): GrooveLength => currentPart(groove).length

/** A track's steps in a part, by default the part being edited. */
export const stepsOf = (groove: Groove, index: number, part = groove.part): (GrooveStep | null)[] => groove.parts[part]?.steps[index] ?? emptySteps()

/** A track's knobs in a part, by default the part being edited: null when they were never set there. */
export const partKnobs = (groove: Groove, index: number, part = groove.part): number[] | null => groove.parts[part]?.knobs[index] ?? null

/** Sets a track's knobs in one part only, by default the part being edited. */
export function setPartKnobs(groove: Groove, index: number, knobs: number[], part = groove.part): Groove {
  const source = groove.parts[part]
  if (!groove.tracks[index] || !source) return groove
  return patchPart(groove, part, { knobs: source.knobs.map((current, i) => (i === index ? [...knobs] : current)) })
}

/** Changes a track's knobs in every part, each from its own (for song-wide edits such as a new sound or kit). */
export function mapTrackKnobs(groove: Groove, index: number, change: (knobs: number[] | null, part: number) => number[] | null): Groove {
  if (!groove.tracks[index]) return groove
  const parts = groove.parts.map((part, p) => ({ ...part, knobs: part.knobs.map((current, i) => (i === index ? change(current, p) : current)) }))
  return { ...groove, parts }
}

/** Copies one track's knobs, or every track's when `index` is omitted, from a part (the one being edited) to all the others. */
export function syncKnobs(groove: Groove, index?: number, from = groove.part): Groove {
  const source = groove.parts[from]
  if (!source || (index !== undefined && !groove.tracks[index])) return groove
  const parts = groove.parts.map((part, p) =>
    p === from ? part : { ...part, knobs: part.knobs.map((current, i) => (index === undefined || i === index ? (source.knobs[i] ? [...source.knobs[i]!] : null) : current)) },
  )
  return { ...groove, parts }
}

/** Where a new track of a kind goes: after the last one of that kind, so drums stay together and so do the instruments. */
export function insertionIndex(kinds: readonly string[], kind: string): number {
  const last = kinds.lastIndexOf(kind)
  return last >= 0 ? last + 1 : kinds.length
}

/** The first `drum<n>` or `synth<n>` no track has. Never plain `drums`: `groove:drums` is the kit's channel. */
function freeGrooveId(groove: Groove, kind: GrooveTrack['kind']): string {
  const prefix = kind === 'drums' ? 'drum' : 'synth'
  const taken = new Set(groove.tracks.map((track) => track.id))
  let n = 1
  while (taken.has(`${prefix}${n}`)) n++
  return `${prefix}${n}`
}

/**
 * A new track after the last one of its kind, with empty steps and `knobs` in every part. A drum track plays `pad`, else the first
 * pad of the kit no drum track plays yet. Unchanged at the limit.
 */
export function addGrooveTrack(groove: Groove, spec: { kind: 'drums'; pad?: number } | { kind: 'synth'; sound: string }, knobs: number[]): Groove {
  if (groove.tracks.length >= MAX_GROOVE_TRACKS) return groove
  const used = new Set(groove.tracks.flatMap((track) => (track.kind === 'drums' ? [track.pad] : [])))
  const track: GrooveTrack =
    spec.kind === 'drums'
      ? { id: freeGrooveId(groove, 'drums'), kind: 'drums', pad: Math.round(clamp(spec.pad ?? Array.from({ length: 16 }, (_, i) => i).find((pad) => !used.has(pad)) ?? 0, 0, 15)), sound: '', muted: false }
      : { id: freeGrooveId(groove, 'synth'), kind: 'synth', pad: 0, sound: spec.sound, muted: false }
  const at = insertionIndex(groove.tracks.map((t) => t.kind), track.kind)
  const insert = <T>(row: T[], item: T) => [...row.slice(0, at), item, ...row.slice(at)]
  const parts = groove.parts.map((part) => ({ ...part, steps: insert(part.steps, emptySteps()), knobs: insert(part.knobs, [...knobs]) }))
  return { ...groove, tracks: insert(groove.tracks, track), parts }
}

/** Removes a track and its steps and knobs in every part, unless it is the last drum track or the last synth track. */
export function removeGrooveTrack(groove: Groove, index: number): Groove {
  const track = groove.tracks[index]
  if (!track || groove.tracks.filter((t) => t.kind === track.kind).length <= 1) return groove
  const without = <T>(row: T[]) => row.filter((_, i) => i !== index)
  // Lanes are keyed by id, and a later track may be given this one's id: they go with the track.
  const parts = groove.parts.map(({ automation, ...part }) => {
    const lanes = dropTrackLanes(automation, track.id)
    return { ...part, steps: without(part.steps), knobs: without(part.knobs), ...(lanes ? { automation: lanes } : {}) }
  })
  return { ...groove, tracks: without(groove.tracks), parts }
}

/** A swing worth storing: 51-75, rounded; straight (50 or less) is none. */
const cleanSwing = (swing: unknown): number | undefined => (finite(swing) && swing > 50 ? Math.round(clamp(swing, 50, 75)) : undefined)

/** A track length worth storing: 1-63, rounded; the longest part's 64 or more is none. */
const cleanLength = (length: unknown): number | undefined => (finite(length) && length < GROOVE_STEPS ? Math.round(clamp(length, 1, GROOVE_STEPS)) : undefined)

/** Sets the steps a track loops on; 64 or more removes it, so the track plays each part's whole length. */
export function setTrackLength(groove: Groove, index: number, length: number): Groove {
  const track = groove.tracks[index]
  const next = cleanLength(length)
  if (!track || next === track.length) return groove
  const { length: _old, ...rest } = track
  return { ...groove, tracks: groove.tracks.map((t, i) => (i === index ? { ...rest, ...(next ? { length: next } : {}) } : t)) }
}

/** The steps a track plays in a part, by default the part being edited: its own length, never past the part's. */
export function trackLength(groove: Groove, index: number, part = groove.part): number {
  const length = groove.parts[part]?.length ?? 16
  return Math.min(length, groove.tracks[index]?.length ?? length)
}

/** Sets a track's swing; 50 (straight) removes it. */
export function setTrackSwing(groove: Groove, index: number, swing: number): Groove {
  const track = groove.tracks[index]
  const next = cleanSwing(swing)
  if (!track || next === track.swing) return groove
  const { swing: _old, ...rest } = track
  return { ...groove, tracks: groove.tracks.map((t, i) => (i === index ? { ...rest, ...(next ? { swing: next } : {}) } : t)) }
}

export function patchTrack(groove: Groove, index: number, patch: Partial<GrooveTrack>): Groove {
  return { ...groove, tracks: groove.tracks.map((track, i) => (i === index ? { ...track, ...patch } : track)) }
}

function patchPart(groove: Groove, index: number, patch: Partial<GroovePart>): Groove {
  return { ...groove, parts: groove.parts.map((part, i) => (i === index ? { ...part, ...patch } : part)) }
}

function setRow(groove: Groove, index: number, row: (GrooveStep | null)[], part = groove.part): Groove {
  const steps = groove.parts[part]?.steps
  if (!steps) return groove
  return patchPart(groove, part, { steps: steps.map((current, i) => (i === index ? row : current)) })
}

function setStep(groove: Groove, index: number, step: number, value: GrooveStep | null, part = groove.part): Groove {
  if (!groove.tracks[index] || !groove.parts[part] || step < 0 || step >= GROOVE_STEPS) return groove
  return setRow(groove, index, stepsOf(groove, index, part).map((current, i) => (i === step ? value : current)), part)
}

/** Adds a drum hit, or removes the one already there. */
export function toggleHit(groove: Groove, index: number, step: number, velocity = 0.8): Groove {
  const on = stepsOf(groove, index)[step]
  return setStep(groove, index, step, on ? null : { notes: [], velocity, gate: 1 })
}

/** A step's split and options, to carry over when its notes change. */
function keptOf(cell: GrooveStep | null | undefined): Omit<GrooveStep, 'notes' | 'velocity' | 'gate'> {
  if (!cell) return {}
  const { notes: _notes, velocity: _velocity, gate: _gate, ...kept } = cell
  return kept
}

/** Puts a note or a chord on a synth step, by default in the part being edited; no notes clears the step. Split and the step options stay. */
export function setStepNotes(groove: Groove, index: number, step: number, notes: number[], velocity = 0.8, gate = 1, part = groove.part): Groove {
  const sorted = [...new Set(notes)].sort((a, b) => a - b)
  const kept = keptOf(stepsOf(groove, index, part)[step])
  return setStep(groove, index, step, sorted.length ? { notes: sorted, velocity, gate, ...kept } : null, part)
}

/** Only the options that differ from the default, in range: what a step stores. */
function cleanOptions(options: Record<string, unknown>): StepOptions {
  const out: StepOptions = {}
  const probability = finite(options.probability) ? Math.round(clamp(options.probability, 0, 100)) : 100
  const ratchet = finite(options.ratchet) ? Math.round(clamp(options.ratchet, 1, MAX_RATCHET)) : 1
  if (probability < 100) out.probability = probability
  if (ratchet > 1) out.ratchet = ratchet
  if (options.accent === true) out.accent = true
  return out
}

/** Changes a filled step's probability, ratchet or accent, by default in the part being edited; an empty step is left alone. */
export function setStepOptions(groove: Groove, index: number, step: number, options: StepOptions, part = groove.part): Groove {
  const cell = stepsOf(groove, index, part)[step]
  if (!cell) return groove
  const { probability, ratchet, accent, ...rest } = cell
  const next = cleanOptions({ ...cell, ...options })
  if (next.probability === probability && next.ratchet === ratchet && next.accent === accent) return groove
  return setStep(groove, index, step, { ...rest, ...next }, part)
}

/**
 * The nearest step before `step` in a part's row that holds something, if its notes still sound at `step`. A step
 * that may play differently from pass to pass (ratchet, probability) holds nothing into the next one.
 */
function soundingBefore(row: (GrooveStep | null)[], step: number): GrooveStep | null {
  for (let back = 1; back <= step; back++) {
    const cell = row[step - back]
    if (cell) return cell.gate >= back && !neverTies(cell) ? cell : null
  }
  return null
}

/**
 * The notes of a synth step that carry on from the step before it instead of playing again: the ones that step
 * still sounds when this one starts, unless this step is split. A part's first step never holds, so each pass of
 * the part starts its notes again.
 */
export function heldNotes(row: (GrooveStep | null)[], step: number): number[] {
  return row[step]?.split ? [] : sharedNotes(row, step)
}

/**
 * The notes of a synth step that the step before it still sounds, split or not: what Split and Tie act on. A ratcheted
 * step, or one that may not play, never ties, so the grid draws what is heard whatever the rolls.
 */
export function sharedNotes(row: (GrooveStep | null)[], step: number): number[] {
  const cell = row[step]
  const before = cell && !neverTies(cell) && soundingBefore(row, step)
  return before ? cell.notes.filter((note) => before.notes.includes(note)) : []
}

/** How many steps a note started on `step` lasts, held through the steps after it that keep it, within the part. */
function heldLength(row: (GrooveStep | null)[], step: number, note: number, length: number): number {
  let at = step
  let end = step + (row[step]?.gate ?? 1)
  for (let next = at + 1; next < length && next <= end; next++) {
    const cell = row[next]
    if (!cell) continue
    if (!heldNotes(row, next).includes(note)) break
    at = next
    end = next + cell.gate
  }
  return end - step
}

/** Splits a synth step from the step before it, so its notes play again, or joins it back. */
export function toggleSplit(groove: Groove, index: number, step: number): Groove {
  const cell = stepsOf(groove, index)[step]
  if (!cell || cell.notes.length === 0) return groove
  const { split, ...rest } = cell
  return setStep(groove, index, step, split ? rest : { ...rest, split: true })
}

export const clearStep = (groove: Groove, index: number, step: number) => setStep(groove, index, step, null)

/** Empties one track in the part being edited. */
export const clearTrack = (groove: Groove, index: number) => (groove.tracks[index] ? setRow(groove, index, emptySteps()) : groove)

/** Which of one page's 16 steps of a track hold something: what the pads show. */
export function pageSteps(groove: Groove, index: number, page: number): boolean[] {
  const steps = stepsOf(groove, index)
  return Array.from({ length: PAGE_STEPS }, (_, i) => Boolean(steps[page * PAGE_STEPS + i]))
}

export function setPartLength(groove: Groove, length: GrooveLength): Groove {
  if (!GROOVE_LENGTHS.includes(length) || partLength(groove) === length) return groove
  return patchPart(groove, groove.part, { length })
}

/**
 * A new part after the others, empty or a copy of `copyOf`, edited next and played last in the song. Either way it
 * starts on a copy of the knobs of the part it copies, else of the part being edited; from then on they are its own.
 */
export function addPart(groove: Groove, copyOf?: number): Groove {
  if (groove.parts.length >= MAX_PARTS) return groove
  const source = copyOf === undefined ? undefined : groove.parts[copyOf]
  const part: GroovePart = {
    name: freeName(groove.parts),
    length: source?.length ?? 16,
    steps: source ? source.steps.map((row) => row.map((step) => (step ? { ...step, notes: [...step.notes] } : null))) : emptyRows(groove.tracks.length),
    knobs: copyKnobs((source ?? currentPart(groove)).knobs),
  }
  // A copy plays the same moves, unless they would take the song over its automation cap.
  const lanes = copyAutomation(source?.automation)
  if (lanes && automationPoints(lanes) + groove.parts.reduce((sum, p) => sum + automationPoints(p.automation), 0) <= MAX_SONG_POINTS) part.automation = lanes
  const index = groove.parts.length
  const song = groove.song.length < MAX_SLOTS ? [...groove.song, { part: index, repeats: 1 }] : groove.song
  return { ...groove, parts: [...groove.parts, part], part: index, song }
}

/** Removes a part and its slots. The last part stays; a song left empty plays the first part. */
export function removePart(groove: Groove, index: number): Groove {
  if (groove.parts.length <= 1 || !groove.parts[index]) return groove
  const parts = groove.parts.filter((_, i) => i !== index)
  const song = groove.song.filter((slot) => slot.part !== index).map((slot) => (slot.part > index ? { ...slot, part: slot.part - 1 } : slot))
  const part = groove.part > index ? groove.part - 1 : Math.min(groove.part, parts.length - 1)
  return { ...groove, parts, part, song: song.length ? song : [{ part: 0, repeats: 1 }] }
}

/** A blank name keeps the old one. */
export function renamePart(groove: Groove, index: number, name: string): Groove {
  const trimmed = name.trim().slice(0, MAX_NAME)
  if (!groove.parts[index] || !trimmed) return groove
  return patchPart(groove, index, { name: trimmed })
}

export const selectPart = (groove: Groove, index: number): Groove =>
  groove.parts[index] && groove.part !== index ? { ...groove, part: index } : groove

export function addSlot(groove: Groove, part: number): Groove {
  if (!groove.parts[part] || groove.song.length >= MAX_SLOTS) return groove
  return { ...groove, song: [...groove.song, { part, repeats: 1 }] }
}

export function removeSlot(groove: Groove, index: number): Groove {
  if (groove.song.length <= 1 || !groove.song[index]) return groove
  return { ...groove, song: groove.song.filter((_, i) => i !== index) }
}

export function moveSlot(groove: Groove, index: number, delta: number): Groove {
  const to = index + delta
  if (!groove.song[index] || to < 0 || to >= groove.song.length) return groove
  const song = [...groove.song]
  const [slot] = song.splice(index, 1)
  song.splice(to, 0, slot)
  return { ...groove, song }
}

export function setRepeats(groove: Groove, index: number, repeats: number): Groove {
  const slot = groove.song[index]
  if (!slot) return groove
  const clamped = Math.round(clamp(repeats, 1, MAX_REPEATS))
  return clamped === slot.repeats ? groove : { ...groove, song: groove.song.map((s, i) => (i === index ? { ...s, repeats: clamped } : s)) }
}

const slotSteps = (groove: Groove, slot: SongSlot) => (groove.parts[slot.part]?.length ?? 16) * slot.repeats

/** Sixteenths the whole arrangement lasts. */
export const songSteps = (groove: Groove): number => groove.song.reduce((sum, slot) => sum + slotSteps(groove, slot), 0)

/** The sixteenth the slot starts on, counted from the start of the song. */
export const slotStart = (groove: Groove, index: number): number =>
  groove.song.slice(0, index).reduce((sum, slot) => sum + slotSteps(groove, slot), 0)

export interface GroovePosition {
  /** The arrangement slot playing, or -1 in Part mode. */
  slot: number
  part: number
  /** The step inside that part. */
  step: number
}

/**
 * Where an absolute sixteenth since playback started falls: in Part mode, the part being edited repeats; in
 * Song mode the arrangement plays and starts over at its end. With `track`, `step` is that track's own step: a
 * track shorter than the part loops on its length, starting again with every pass of the part.
 */
export function positionAt(groove: Groove, absolute: number, mode: PlayMode, track?: number): GroovePosition {
  const at = partPosition(groove, absolute, mode)
  return track === undefined ? at : { ...at, step: at.step % trackLength(groove, track, at.part) }
}

function partPosition(groove: Groove, absolute: number, mode: PlayMode): GroovePosition {
  const step = Math.max(0, Math.floor(absolute))
  if (mode === 'part') return { slot: -1, part: groove.part, step: step % partLength(groove) }
  let left = step % Math.max(1, songSteps(groove))
  for (let slot = 0; slot < groove.song.length; slot++) {
    const steps = slotSteps(groove, groove.song[slot])
    const part = groove.song[slot].part
    if (left < steps) return { slot, part, step: left % groove.parts[part].length }
    left -= steps
  }
  return { slot: 0, part: groove.song[0].part, step: 0 }
}

/**
 * The sixteenths in [from, to) where a different part starts playing than the one before it (the first sixteenth of
 * playback counts), with that part: where the mix moves to that part's knobs.
 */
export function partChanges(groove: Groove, from: number, to: number, mode: PlayMode): { step: number; part: number }[] {
  const out: { step: number; part: number }[] = []
  for (let step = Math.max(0, Math.ceil(from)); step < to; step++) {
    const part = positionAt(groove, step, mode).part
    if (step === 0 || positionAt(groove, step - 1, mode).part !== part) out.push({ step, part })
  }
  return out
}

export interface GrooveEvent {
  track: GrooveTrack
  /** Absolute sixteenth since playback started. */
  step: number
  /** The part it belongs to. */
  part: number
  /**
   * When it starts, in sixteenths since playback started: `step`, or later within it for a ratchet's later hits. Never
   * before `step`, so a scheduler that asks a few sixteenths at a time never misses one.
   */
  at: number
  /** Synth notes, or the pad a drum track plays. */
  notes: number[]
  velocity: number
  /** How long it lasts, in sixteenths (a fraction for a ratchet's hits). */
  gate: number
}

/** The soloed track's id, or null when there is no solo or the song no longer has that track. */
export function grooveSolo(groove: Groove, solo: string | null | undefined): string | null {
  return solo && groove.tracks.some((track) => track.id === solo) ? solo : null
}

/** Whether a track is silent: with a solo, every other track is, the soloed one sounds even if muted. */
export const grooveTrackSilent = (track: GrooveTrack, solo: string | null) => (solo ? track.id !== solo : track.muted)

/**
 * The events of the absolute sixteenths in [from, to). A synth note that the next steps of its part repeat while it
 * still sounds, without being split, is one event held across them (`heldNotes`); those steps do not start it again.
 * A step that fails its probability roll plays nothing this pass; a ratchet makes equal hits within the step's gate;
 * an accent raises the velocity. `solo` is the soloed track's id (see `grooveSolo`).
 */
export function grooveEvents(groove: Groove, from: number, to: number, mode: PlayMode, solo?: string | null): GrooveEvent[] {
  const out: GrooveEvent[] = []
  const soloed = grooveSolo(groove, solo)
  for (let step = Math.max(0, Math.ceil(from)); step < to; step++) {
    groove.tracks.forEach((track, index) => {
      const at = positionAt(groove, step, mode, index)
      const cell = stepsOf(groove, index, at.part)[at.step]
      if (!cell || grooveTrackSilent(track, soloed)) return
      if (!stepPlays(cell.probability, groove.seed, at.part, step, track.id)) return
      const velocity = accented(cell.velocity, cell.accent)
      // Swing goes by the song's sixteenths, not the track's steps, so it keeps the feel across parts and passes. A swung
      // step still ends on the grid: a note that ran into the next step would overlap that step's own start of it.
      const start = stepStart(step, 1, track.swing ?? 50)
      const push = (notes: number[], gate: number) => {
        for (const hit of ratchetHits(start, gate - (start - step), cell.ratchet)) out.push({ track, step, part: at.part, at: hit.at, notes, velocity, gate: hit.length })
      }
      if (track.kind === 'drums') {
        push([track.pad], cell.gate)
        return
      }
      // Notes that start here, grouped by how long they are held.
      const row = stepsOf(groove, index, at.part)
      const held = heldNotes(row, at.step)
      const lengths = new Map<number, number[]>()
      for (const note of cell.notes) {
        if (held.includes(note)) continue
        const gate = heldLength(row, at.step, note, trackLength(groove, index, at.part))
        lengths.set(gate, [...(lengths.get(gate) ?? []), note])
      }
      for (const [gate, notes] of lengths) push(notes, gate)
    })
  }
  return out
}

/**
 * The events left once the steps in `recorded` (`trackId:absoluteStep`, notes recorded live that already sound) are
 * taken out: every event of such a step, a ratchet's later hits and a chord's notes of other lengths too. Each key is
 * used once, so the next pass plays the step again.
 */
export function withoutRecorded(events: GrooveEvent[], recorded: Set<string>): GrooveEvent[] {
  const skipped = new Set<string>()
  for (const event of events) {
    const key = `${event.track.id}:${event.step}`
    if (recorded.delete(key)) skipped.add(key)
  }
  return skipped.size ? events.filter((event) => !skipped.has(`${event.track.id}:${event.step}`)) : events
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
    ...(!drums && step.split === true ? { split: true } : {}),
    ...cleanOptions(step),
  }
}

const validKnobs = (raw: unknown): number[] | null =>
  Array.isArray(raw) && raw.length === LAYER_KNOB_COUNT && raw.every(finite) ? raw.map((v) => clamp(v, 0, 1)) : null
const validRow = (raw: unknown, drums: boolean) => emptySteps().map((_, i) => (Array.isArray(raw) ? validStep(raw[i], drums) : null))
const validLength = (raw: unknown): GrooveLength => GROOVE_LENGTHS.find((option) => option === raw) ?? 16

/** Checks a saved groove: null when its shape is wrong (no tracks, too many, an id twice), otherwise a copy with out-of-range values brought back in. */
export function validateGroove(raw: unknown): Groove | null {
  if (!raw || typeof raw !== 'object') return null
  const groove = raw as Record<string, unknown>
  if (typeof groove.kit !== 'string' || !Array.isArray(groove.tracks) || groove.tracks.length === 0 || groove.tracks.length > MAX_GROOVE_TRACKS) return null
  const tracks: GrooveTrack[] = []
  // Patterns saved before parts existed keep their steps on the tracks: they become part A.
  const oldRows: (GrooveStep | null)[][] = []
  // Songs saved before knobs were per part keep them on the tracks: every part starts from them.
  const oldKnobs: (number[] | null)[] = []
  for (const item of groove.tracks) {
    if (!item || typeof item !== 'object') return null
    const t = item as Record<string, unknown>
    if (typeof t.id !== 'string' || (t.kind !== 'drums' && t.kind !== 'synth') || typeof t.sound !== 'string') return null
    if (tracks.some((other) => other.id === t.id)) return null
    const swing = cleanSwing(t.swing)
    const length = cleanLength(t.length)
    const track: GrooveTrack = {
      id: t.id, kind: t.kind, pad: finite(t.pad) ? Math.round(clamp(t.pad, 0, 15)) : 0, sound: t.sound, muted: Boolean(t.muted),
      ...(swing ? { swing } : {}), ...(length ? { length } : {}),
    }
    if (t.kind === 'synth' && isWheelMode(t.wheel) && t.wheel !== 'mod') track.wheel = t.wheel
    const midiOut = validMidiOut(t.midiOut)
    if (midiOut) track.midiOut = midiOut
    oldKnobs.push(validKnobs(t.knobs))
    tracks.push(track)
    oldRows.push(validRow(t.steps, t.kind === 'drums'))
  }
  const rowsOf = (raw: unknown) => tracks.map((track, i) => validRow(Array.isArray(raw) ? raw[i] : null, track.kind === 'drums'))
  const knobsOf = (raw: unknown) => tracks.map((_, i) => (Array.isArray(raw) ? validKnobs(raw[i]) : null) ?? (oldKnobs[i] ? [...oldKnobs[i]!] : null))
  // Songs saved before seeds all get the same one: their steps have no probability, so it changes nothing they play.
  const seed = finite(groove.seed) ? Math.trunc(groove.seed) >>> 0 : DEFAULT_SEED
  if (!Array.isArray(groove.parts)) {
    return { kit: groove.kit, tracks, parts: [{ name: 'A', length: validLength(groove.length), steps: oldRows, knobs: knobsOf(null) }], part: 0, song: [{ part: 0, repeats: 1 }], seed }
  }
  const parts: GroovePart[] = []
  // Saved part index -> its index once broken parts are dropped, so the song and the cursor keep their parts.
  const kept = new Map<unknown, number>()
  let room = MAX_SONG_POINTS
  groove.parts.slice(0, MAX_PARTS).forEach((item, index) => {
    if (!item || typeof item !== 'object') return
    const p = item as Record<string, unknown>
    const name = typeof p.name === 'string' && p.name.trim() ? p.name.trim().slice(0, MAX_NAME) : freeName(parts)
    kept.set(index, parts.length)
    const automation = validAutomation(p.automation, tracks, room)
    room -= automationPoints(automation)
    parts.push({ name, length: validLength(p.length), steps: rowsOf(p.steps), knobs: knobsOf(p.knobs), ...(automation ? { automation } : {}) })
  })
  if (parts.length === 0) return null
  const song = (Array.isArray(groove.song) ? groove.song : [])
    .filter((slot): slot is Record<string, unknown> => Boolean(slot) && typeof slot === 'object' && kept.has(slot.part))
    .slice(0, MAX_SLOTS)
    .map((slot) => ({ part: kept.get(slot.part)!, repeats: finite(slot.repeats) ? Math.round(clamp(slot.repeats, 1, MAX_REPEATS)) : 1 }))
  const part = kept.get(groove.part) ?? 0
  return { kit: groove.kit, tracks, parts, part, song: song.length ? song : [{ part: 0, repeats: 1 }], seed }
}
