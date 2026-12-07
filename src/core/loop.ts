import { insertionIndex, validateGroove, type Groove } from './groove'
import { SCALES, type ScaleId } from './theory'
import { validMidiOut, type MidiOut } from './midiOut'
import { isWheelMode, type WheelMode } from './wheelFx'

export interface LoopNote {
  /** Position in beats from the loop start, always within [0, loop length). */
  start: number
  /** Length in beats. Drum hits use a nominal length and ignore it on playback. */
  duration: number
  /** MIDI note for melodic tracks, pad index (0-15) for the drum track. */
  note: number
  velocity: number
}

export type TrackKind = 'drums' | 'keys'

export interface Track {
  id: string
  kind: TrackKind
  /** Instrument id for keys tracks, kit id for the drum track. */
  sound: string
  volume: number
  muted: boolean
  notes: LoopNote[]
  /**
   * This layer's knobs, in `KNOBS` order without the last one (pad volume, shared by the whole loop).
   * Absent until a knob is turned on this layer; until then it uses the loop's shared values.
   */
  knobs?: number[]
  /** What the mod wheel does for notes played live on this keys layer; absent is `mod`, plain modulation. */
  wheel?: WheelMode
  /** Also (or only) sends this layer's notes to an external MIDI output; absent sends nothing. */
  midiOut?: MidiOut
}

/** How many knobs each layer keeps for itself: all but the pad volume. */
export const LAYER_KNOB_COUNT = 7

/**
 * Layers a loop may hold, pads and keys together. Every layer on a plugin is one instance, and Groove's synth tracks
 * and kit share the helper's 32 with them.
 */
export const MAX_LOOP_TRACKS = 8

/** The first id of the form `<prefix><n>` no track has; the first pad layer is plain `drums`, as it always was. */
function freeTrackId(tracks: readonly Track[], kind: TrackKind): string {
  const taken = new Set(tracks.map((track) => track.id))
  if (kind === 'drums' && !taken.has('drums')) return 'drums'
  const prefix = kind === 'drums' ? 'drums' : 'keys'
  let n = kind === 'drums' ? 2 : 1
  while (taken.has(`${prefix}${n}`)) n++
  return `${prefix}${n}`
}

/** A new empty layer after the others of its kind: keys play an instrument, pads a kit. Unchanged at the limit. */
export function addLayer(tracks: readonly Track[], kind: TrackKind, sound: string): Track[] {
  if (tracks.length >= MAX_LOOP_TRACKS) return tracks as Track[]
  const at = insertionIndex(tracks.map((track) => track.kind), kind)
  const track: Track = { id: freeTrackId(tracks, kind), kind, sound, volume: 0.8, muted: false, notes: [] }
  return [...tracks.slice(0, at), track, ...tracks.slice(at)]
}

/** Removes a layer, unless it is the last pad layer or the last keys layer: a loop always has both. */
export function removeLayer(tracks: readonly Track[], id: string): Track[] {
  const track = tracks.find((t) => t.id === id)
  if (!track || tracks.filter((t) => t.kind === track.kind).length <= 1) return tracks as Track[]
  return tracks.filter((t) => t.id !== id)
}

export const GRIDS = { off: 0, '1/4': 1, '1/8': 0.5, '1/8T': 1 / 3, '1/16': 0.25, '1/16T': 1 / 6, '1/32': 0.125 } as const
export type GridId = keyof typeof GRIDS

const wrap = (beat: number, length: number) => ((beat % length) + length) % length

/** Snaps a beat to the grid and wraps it into the loop. A grid of 0 only wraps. */
export function quantizeBeat(beat: number, grid: number, loopBeats: number): number {
  const snapped = grid > 0 ? Math.round(beat / grid) * grid : beat
  // Float noise from triplet grids must not push a note past the loop end.
  const wrapped = wrap(snapped, loopBeats)
  return loopBeats - wrapped < 1e-6 ? 0 : wrapped
}

export function quantizeNotes(notes: LoopNote[], grid: number, loopBeats: number): LoopNote[] {
  return notes.map((note) => ({ ...note, start: quantizeBeat(note.start, grid, loopBeats) }))
}

/** Grid that timing assist uses when Quantize is off: a beginner still needs a grid to land on. */
export const ASSIST_GRID = GRIDS['1/16']

/**
 * Adds a played note the way timing assist hears it, for players who are still learning.
 * The start lands on the grid and the length becomes a whole number of grid steps.
 * A note that ends just short of the next note is stretched to meet it, so lines sound
 * connected instead of choppy. A note that would still be ringing when the same pitch
 * plays again is cut there, and the earlier note is cut where the new one starts.
 * A repeat of the same pitch on the same step (a double hit) keeps only the louder one.
 * `drums` skips the length rules: drum hits ignore duration on playback.
 */
export function placeNote(notes: LoopNote[], played: LoopNote, grid: number, loopBeats: number, drums = false): LoopNote[] {
  const step = grid > 0 ? grid : ASSIST_GRID
  const start = quantizeBeat(played.start, step, loopBeats)
  const ahead = (from: number, to: number) => wrap(to - from, loopBeats)
  const twin = notes.findIndex((n) => n.note === played.note && Math.abs(ahead(start, n.start)) < 1e-6)
  if (twin >= 0) {
    if (notes[twin].velocity >= played.velocity) return notes
    notes = notes.filter((_, index) => index !== twin)
  }
  if (drums) return [...notes, { ...played, start, duration: played.duration }]

  let duration = Math.min(loopBeats, Math.max(step, Math.round(played.duration / step) * step))
  const later = notes.map((n) => ahead(start, n.start)).filter((gap) => gap > 1e-6)
  const next = later.length ? Math.min(...later) : Infinity
  if (next - duration > 1e-6 && next - duration <= step + 1e-6) duration = next
  const samePitch = notes.filter((n) => n.note === played.note).map((n) => ahead(start, n.start)).filter((gap) => gap > 1e-6)
  const nextSame = samePitch.length ? Math.min(...samePitch) : Infinity
  if (nextSame < duration) duration = nextSame

  // Notes usually arrive in playing order, so the earlier ones are fitted against this one too.
  const onsets = notes.map((n) => n.start)
  const fitted = notes.map((n) => {
    const gap = ahead(n.start, start)
    if (gap < 1e-6) return n
    if (n.note === played.note && gap < n.duration) return { ...n, duration: gap }
    const isNext = onsets.every((o) => { const d = ahead(n.start, o); return d < 1e-6 || d >= gap - 1e-6 })
    return isNext && gap - n.duration > 1e-6 && gap - n.duration <= step + 1e-6 ? { ...n, duration: gap } : n
  })
  return [...fitted, { ...played, start, duration }]
}

/** Runs every note of a track through `placeNote` again, in time order: the assist applied after the fact. */
const onStep = (pos: number, step: number) => Math.abs(pos / step - Math.round(pos / step)) < 1e-6
/** How strongly a grid position pulls a hit: the beat most, then the eighth, then smaller steps. */
const pull = (pos: number) => (onStep(pos, 1) ? 2 : onStep(pos, 0.5) ? 1.5 : 1)

/**
 * Easy mode's grid. Beats and eighths pull from further away than smaller steps, so a hit
 * that is a bit off lands on the beat, while a sixteenth you land right on stays one.
 * Returns an absolute (unwrapped) beat on the grid.
 */
export function magneticBeat(beat: number, grid: number): number {
  const step = grid > 0 ? grid : ASSIST_GRID
  let best = beat
  let bestScore = Infinity
  for (let k = Math.floor((beat - 1) / step); k <= Math.ceil((beat + 1) / step); k++) {
    const pos = k * step
    const score = Math.abs(beat - pos) / pull(pos)
    if (score < bestScore - 1e-9) {
      best = pos
      bestScore = score
    }
  }
  return best
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

/**
 * Takes the drift out of a take: a player who is still learning drifts ahead of or behind
 * the click for a while, so a whole stretch lands a sixteenth off. Each hit is moved by the
 * typical offset of the hits around it (half a bar either side) from the nearest eighth.
 * Only spaced-out hits are measured: in a run of sixteenths an offset of a sixteenth is
 * the rhythm, not drift. `beats` are raw absolute beats of one track, in any order.
 */
/** A hit with no other hit closer than about an eighth (notes of one chord count as one). */
const spacedOut = (beats: number[], b: number) => beats.every((o) => Math.abs(o - b) < 0.05 || Math.abs(o - b) >= 0.45)

export function steadyTiming(beats: number[]): number[] {
  const sparse = beats.filter((b) => spacedOut(beats, b))
  return beats.map((b) => {
    const around = sparse.filter((o) => Math.abs(o - b) <= 2.5)
    if (around.length < 3) return b
    const drift = median(around.map((o) => o - Math.round(o * 2) / 2))
    return Math.abs(drift) < 0.06 ? b : b - drift
  })
}

const BAR_BEATS = 4

/**
 * Moves a hit one grid step when the other bars agree it belongs there: the same sound
 * sits at that spot of the bar in two or more other bars and nowhere at the spot it was played.
 * `context` is every note of the track, this take included, as loop positions.
 */
function followPattern(pos: number, note: number, context: { pos: number; note: number }[], step: number, loopBeats: number): number {
  const bars = Math.floor(loopBeats / BAR_BEATS)
  if (bars < 3) return pos
  const barsWith = (at: number) => {
    const bar = Math.floor(at / BAR_BEATS)
    const offset = at - bar * BAR_BEATS
    const found = new Set<number>()
    for (const c of context) {
      const cBar = Math.floor(c.pos / BAR_BEATS)
      if (c.note === note && cBar !== bar && Math.abs(c.pos - cBar * BAR_BEATS - offset) < 1e-6) found.add(cBar)
    }
    return found.size
  }
  if (barsWith(pos) > 0) return pos
  let best = pos
  let votes = 1
  for (const delta of [-step, step]) {
    const moved = quantizeBeat(pos + delta, step, loopBeats)
    const count = barsWith(moved)
    if (count > votes) {
      best = moved
      votes = count
    }
  }
  return best
}

/** One hit of a take as it was played, before easy mode touches it. `start` is a raw absolute beat. */
export interface TakeHit {
  start: number
  duration: number
  note: number
  velocity: number
}

/**
 * Easy mode's pass over a finished take of one track: drift out, hits pulled onto the beat,
 * outliers back into the bar pattern, then placed one by one as during the take (lengths,
 * gaps, overlaps and double hits). `base` is the track as it was before the take.
 */
export function assistTake(base: LoopNote[], hits: TakeHit[], grid: number, loopBeats: number, drums = false): LoopNote[] {
  const step = grid > 0 ? grid : ASSIST_GRID
  const raw = hits.map((h) => h.start)
  const steady = steadyTiming(raw)
  // The beat's pull is for single hits; inside a fast run it would drag notes onto each other.
  const snap = (b: number, i: number) => (spacedOut(raw, raw[i]) ? magneticBeat(b, step) : b)
  const placed = hits.map((h, i) => ({ pos: quantizeBeat(snap(steady[i], i), step, loopBeats), note: h.note }))
  const context = [...base.map((n) => ({ pos: n.start, note: n.note })), ...placed]
  return hits.reduce((notes, h, i) => {
    const start = followPattern(placed[i].pos, h.note, context, step, loopBeats)
    return placeNote(notes, { ...h, start }, step, loopBeats, drums)
  }, base)
}

export function tidyNotes(notes: LoopNote[], grid: number, loopBeats: number, drums = false): LoopNote[] {
  return [...notes].sort((a, b) => a.start - b.start).reduce<LoopNote[]>((out, n) => placeNote(out, n, grid, loopBeats, drums), [])
}

/**
 * How far a dragged note really moves: the drag is free, but the note lands on
 * the grid. Returns the offset to apply to it and to everything moved with it.
 */
export function snapDelta(start: number, rawDelta: number, grid: number, loopBeats: number): number {
  return quantizeBeat(start + rawDelta, grid, loopBeats) - start
}

/** Moves the selected notes (by index) in time, wrapping around the loop. Other notes are untouched. */
export function shiftNotes(notes: LoopNote[], selected: ReadonlySet<number>, delta: number, loopBeats: number): LoopNote[] {
  return notes.map((note, index) => (selected.has(index) ? { ...note, start: quantizeBeat(note.start + delta, 0, loopBeats) } : note))
}

/**
 * How far a copy goes: one beat, half a bar or whole bars, whichever first holds the
 * selection, so a duplicated figure lands where it would naturally repeat.
 */
function copyOffset(span: number): number {
  if (span <= 1 + 1e-9) return 1
  if (span <= 2 + 1e-9) return 2
  return Math.ceil(span / BAR_BEATS - 1e-9) * BAR_BEATS
}

/** Copies the selected notes right after themselves. The copies are appended; `added` holds their indices. */
export function duplicateNotes(notes: LoopNote[], selected: ReadonlySet<number>, loopBeats: number): { notes: LoopNote[]; added: number[] } {
  const chosen = notes.filter((_, index) => selected.has(index))
  if (chosen.length === 0) return { notes, added: [] }
  const from = Math.min(...chosen.map((note) => note.start))
  const to = Math.max(...chosen.map((note) => note.start + note.duration))
  const offset = copyOffset(to - from)
  const copies = chosen.map((note) => ({ ...note, start: quantizeBeat(note.start + offset, 0, loopBeats) }))
  return { notes: [...notes, ...copies], added: copies.map((_, i) => notes.length + i) }
}

/** Scales the selected notes in time from the first of them: 2 makes them twice as long and slow, 0.5 half. */
export function stretchNotes(notes: LoopNote[], selected: ReadonlySet<number>, factor: number, loopBeats: number): LoopNote[] {
  const starts = notes.filter((_, index) => selected.has(index)).map((note) => note.start)
  if (starts.length === 0) return notes
  const anchor = Math.min(...starts)
  return notes.map((note, index) =>
    selected.has(index)
      ? { ...note, start: quantizeBeat(anchor + (note.start - anchor) * factor, 0, loopBeats), duration: Math.min(loopBeats, Math.max(0.05, note.duration * factor)) }
      : note,
  )
}

export function removeNotes(notes: LoopNote[], selected: ReadonlySet<number>): LoopNote[] {
  return notes.filter((_, index) => !selected.has(index))
}

/** Indices of the notes that start inside a time range (either order of the bounds). */
export function notesInRange(notes: LoopNote[], a: number, b: number): number[] {
  const [from, to] = a <= b ? [a, b] : [b, a]
  return notes.flatMap((note, index) => (note.start >= from && note.start <= to ? [index] : []))
}

export interface ScheduledNote extends LoopNote {
  /** Absolute beat (not wrapped) at which this occurrence starts. */
  at: number
  /** The loop note this occurrence comes from. */
  source: LoopNote
}

/**
 * Occurrences of loop notes whose start falls in the absolute beat window
 * [from, to). The window may span any number of loop repetitions.
 */
export function notesInWindow(notes: LoopNote[], from: number, to: number, loopBeats: number): ScheduledNote[] {
  const out: ScheduledNote[] = []
  if (to <= from || loopBeats <= 0) return out
  const firstCycle = Math.floor(from / loopBeats)
  const lastCycle = Math.floor((to - 1e-9) / loopBeats)
  for (let cycle = firstCycle; cycle <= lastCycle; cycle++) {
    for (const note of notes) {
      const at = cycle * loopBeats + note.start
      if (at >= from && at < to) out.push({ ...note, at, source: note })
    }
  }
  return out.sort((a, b) => a.at - b.at)
}

/** Shorter than this, a note is only a click: not worth sounding. */
const MIN_NOTE_SECONDS = 0.03

/**
 * What is left of a note whose start the scheduler reached too late (a stalled or
 * throttled timer). Web Audio would run its whole envelope in the past and the note
 * would come out silent, so it starts now and keeps its original end instead.
 * Null when nothing audible is left. Times are in seconds on the audio clock.
 */
export function catchUp(time: number, seconds: number, now: number): { time: number; seconds: number } | null {
  if (time >= now) return { time, seconds }
  const left = time + seconds - now
  return left < MIN_NOTE_SECONDS ? null : { time: now, seconds: left }
}

/** Fits notes into a new loop length: shortening drops what no longer fits, doubling repeats the content. */
export function resizeNotes(notes: LoopNote[], oldBeats: number, newBeats: number): LoopNote[] {
  if (newBeats < oldBeats) return notes.filter((note) => note.start < newBeats)
  const out: LoopNote[] = []
  for (let offset = 0; offset < newBeats; offset += oldBeats) {
    for (const note of notes) if (note.start + offset < newBeats) out.push({ ...note, start: note.start + offset })
  }
  return out
}

/** Standard MIDI file (format 1) of the loop, one track per loop track. Drums go to channel 10. */
export function toMidiFile(tracks: Track[], bpm: number, drumNotes: number[]): Uint8Array {
  const PPQ = 480
  const varLen = (value: number) => {
    const bytes = [value & 0x7f]
    while ((value >>= 7) > 0) bytes.unshift((value & 0x7f) | 0x80)
    return bytes
  }
  const chunk = (id: string, body: number[]) => [
    ...[...id].map((c) => c.charCodeAt(0)),
    (body.length >>> 24) & 0xff,
    (body.length >>> 16) & 0xff,
    (body.length >>> 8) & 0xff,
    body.length & 0xff,
    ...body,
  ]
  const tempo = Math.round(60_000_000 / Math.max(1, bpm))
  const tempoTrack = [0, 0xff, 0x51, 3, (tempo >> 16) & 0xff, (tempo >> 8) & 0xff, tempo & 0xff, 0, 0xff, 0x2f, 0]
  const chunks = [chunk('MTrk', tempoTrack)]
  let melodicChannel = 0
  for (const track of tracks) {
    if (track.notes.length === 0) continue
    const channel = track.kind === 'drums' ? 9 : melodicChannel++ % 9
    const events: { tick: number; bytes: number[] }[] = []
    for (const note of track.notes) {
      const rawPitch = track.kind === 'drums' ? (drumNotes[note.note] ?? 36) : note.note
      const pitch = Math.max(0, Math.min(127, Math.round(rawPitch)))
      const on = Math.max(0, Math.round(note.start * PPQ))
      const off = on + Math.max(1, Math.round((track.kind === 'drums' ? 0.25 : note.duration) * PPQ))
      const vel = Math.max(1, Math.min(127, Math.round(note.velocity * 127)))
      events.push({ tick: on, bytes: [0x90 | channel, pitch, vel] })
      events.push({ tick: off, bytes: [0x80 | channel, pitch, 0] })
    }
    events.sort((a, b) => a.tick - b.tick || a.bytes[0] - b.bytes[0])
    const body: number[] = []
    let last = 0
    for (const event of events) {
      body.push(...varLen(event.tick - last), ...event.bytes)
      last = event.tick
    }
    body.push(0, 0xff, 0x2f, 0)
    chunks.push(chunk('MTrk', body))
  }
  const header = chunk('MThd', [0, 1, 0, chunks.length, (PPQ >> 8) & 0xff, PPQ & 0xff])
  return Uint8Array.from([...header, ...chunks.flat()])
}

/** The loop as a song file and the saved session both hold it. */
export interface LoopFields {
  bpm?: number
  bars?: number
  tracks?: Track[]
  armed?: string
  key?: number
  scale?: ScaleId
  knobs?: number[]
  quantize?: GridId
}

export interface ValidatedSong extends LoopFields {
  tracks: Track[]
  /** The Groove song, only when the file has a valid one: files saved before it was written have none. */
  groove?: Groove
  /** The view the file was saved from. Files saved before it was written have none. */
  kind?: SongKind
}

/** A project file is saved from the loop (Tocar) or from Groove, and opens in that view. */
export type SongKind = 'loop' | 'groove'
/** The extension of project files. Older ones were saved as `.compas.json` and still open. */
export const SONG_EXTENSION = '.compas'

/** Longest loop, in bars. A first take that runs longer is cut here. */
export const MAX_BARS = 16
/** A loop set by the first take is never shorter than this: the length a new loop always had. */
const MIN_FIRST_TAKE_BARS = 2

/**
 * The loop length the first take of an empty project sets: every bar the player reached
 * is kept, at least 2. Stopping within the first beat of a new bar does not count that bar,
 * and a note on the downbeat right after the last bar is the loop starting over.
 * `stopBeat` is where recording stopped; `starts` are the recorded note starts, unwrapped.
 */
export function firstTakeBars(stopBeat: number, starts: number[]): number {
  const played = Math.ceil((stopBeat - 1) / BAR_BEATS)
  const reached = Math.max(0, ...starts.map((start) => Math.ceil(start / BAR_BEATS - 1e-9)))
  return Math.min(MAX_BARS, Math.max(MIN_FIRST_TAKE_BARS, played, reached))
}
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/** One track of a loop, sanitized; null when it is not a track. */
function validateTrack(item: unknown, length: number): Track | null {
  if (!item || typeof item !== 'object') return null
  const t = item as Record<string, unknown>
  if (typeof t.id !== 'string' || !t.id || (t.kind !== 'drums' && t.kind !== 'keys') || typeof t.sound !== 'string') return null
  if (!Array.isArray(t.notes)) return null
  const maxNote = t.kind === 'drums' ? 15 : 127
  const notes: LoopNote[] = []
  for (const n of t.notes) {
    if (!n || typeof n !== 'object') continue
    const note = n as Record<string, unknown>
    if (!finite(note.start) || !finite(note.duration) || !finite(note.note) || !finite(note.velocity)) continue
    // Values the app records itself stay exactly as they are (a start off the grid, a short-gate arpeggio,
    // a key hit at MIDI velocity 1): only a start outside the loop is wrapped, only a length or velocity
    // that is not above zero is repaired. A note may outlast its loop, because shortening the loop keeps
    // note lengths, but never the longest loop.
    notes.push({
      start: note.start >= 0 && note.start < length ? note.start : quantizeBeat(note.start, 0, length),
      duration: note.duration > 0 ? Math.min(note.duration, MAX_BARS * 4) : 0.05,
      note: Math.round(clamp(note.note, 0, maxNote)),
      velocity: note.velocity > 0 ? Math.min(note.velocity, 1) : 0.01,
    })
  }
  const track: Track = {
    id: t.id,
    kind: t.kind,
    sound: t.sound,
    volume: finite(t.volume) ? clamp(t.volume, 0, 1) : 0.8,
    muted: Boolean(t.muted),
    notes,
  }
  if (Array.isArray(t.knobs) && t.knobs.length === LAYER_KNOB_COUNT && t.knobs.every(finite)) track.knobs = t.knobs.map((v) => clamp(v, 0, 1))
  if (t.kind === 'keys' && isWheelMode(t.wheel) && t.wheel !== 'mod') track.wheel = t.wheel
  const midiOut = validMidiOut(t.midiOut)
  if (midiOut) track.midiOut = midiOut
  return track
}

/**
 * The track set of a loop, sanitized; null unless there are drums and keys, at most `MAX_LOOP_TRACKS`, each id once. Without `fallback` every track must
 * be well formed. With it, a track that is not gives way to the fallback track at its place, unless a kept track
 * already has that id (two tracks must never share one), and is dropped when there is none: the set is never padded.
 */
function validateTracks(raw: unknown, length: number, fallback?: readonly Track[]): Track[] | null {
  if (!Array.isArray(raw)) return null
  const checked = Array.from(raw, (item) => validateTrack(item, length))
  let tracks: Track[]
  if (!fallback) {
    if (checked.some((track) => !track)) return null
    tracks = checked as Track[]
  } else {
    const kept = new Set(checked.flatMap((track) => (track ? [track.id] : [])))
    tracks = checked.flatMap((track, index) => {
      if (track) return [track]
      const replacement = fallback[index] && !kept.has(fallback[index].id) ? validateTrack(fallback[index], length) : null
      return replacement ? [replacement] : []
    })
  }
  if (tracks.length > MAX_LOOP_TRACKS || new Set(tracks.map((t) => t.id)).size !== tracks.length) return null
  if (!tracks.some((t) => t.kind === 'drums') || !tracks.some((t) => t.kind === 'keys')) return null
  return tracks
}

// `in` would also accept inherited names such as 'constructor', which are not scales or grids.
const ownKey = <T extends object>(table: T, value: unknown): value is keyof T & string => typeof value === 'string' && Object.hasOwn(table, value)

/**
 * Checks each loop field on its own, with the rules song files are opened with: a field that does not fit
 * is left out, so the caller keeps its own value. The armed layer is only given with a valid track set.
 * Song files give no `fallbackTracks`, so one malformed track rejects the set; the saved session gives its
 * default tracks, so a malformed track is replaced by the default at its place and the others are kept.
 */
export function validateLoop(raw: Record<string, unknown>, fallbackTracks?: readonly Track[]): LoopFields {
  const bars = finite(raw.bars) && Math.round(raw.bars) >= 1 && Math.round(raw.bars) <= MAX_BARS ? Math.round(raw.bars) : undefined
  const tracks = validateTracks(raw.tracks, (bars ?? 2) * 4, fallbackTracks)
  const result: LoopFields = {}
  if (tracks) result.tracks = tracks
  if (finite(raw.bpm)) result.bpm = Math.round(clamp(raw.bpm, 30, 240))
  if (bars !== undefined) result.bars = bars
  if (tracks) {
    const keysIds = new Set(tracks.filter((t) => t.kind === 'keys').map((t) => t.id))
    result.armed = typeof raw.armed === 'string' && keysIds.has(raw.armed) ? raw.armed : tracks.find((t) => t.kind === 'keys')!.id
  }
  if (finite(raw.key)) result.key = ((Math.round(raw.key) % 12) + 12) % 12
  if (ownKey(SCALES, raw.scale)) result.scale = raw.scale
  if (Array.isArray(raw.knobs) && raw.knobs.length === 8 && raw.knobs.every(finite)) {
    result.knobs = raw.knobs.map((v) => clamp(v, 0, 1))
  }
  if (ownKey(GRIDS, raw.quantize)) result.quantize = raw.quantize
  return result
}

/** Validates and sanitizes an imported `.compas` (or older `.compas.json`) file. Returns null if malformed. */
export function validateSong(raw: unknown): ValidatedSong | null {
  if (!raw || typeof raw !== 'object') return null
  const song = raw as Record<string, unknown>
  if (song.format !== 'compas-song') return null
  const { tracks, ...loop } = validateLoop(song)
  if (!tracks) return null
  const result: ValidatedSong = { tracks, ...loop }
  const groove = song.groove === undefined ? null : validateGroove(song.groove)
  if (groove) result.groove = groove
  if (song.kind === 'loop' || song.kind === 'groove') result.kind = song.kind
  return result
}

/** Step edit works on sixteenths: 16 steps to a 4-beat bar. */
export const STEPS_PER_BAR = 16
const STEP_BEATS = 4 / STEPS_PER_BAR

/** The step a beat falls nearest to, counted from the loop start and wrapped at its end. */
const stepOf = (start: number, loopBeats: number) => {
  const total = Math.round(loopBeats / STEP_BEATS)
  return ((Math.round(start / STEP_BEATS) % total) + total) % total
}

/** Which of the 16 steps of one bar hold a hit of one drum pad. A hit played off the grid counts for its nearest step. */
export function drumSteps(notes: LoopNote[], pad: number, bar: number, loopBeats: number): boolean[] {
  const steps = Array<boolean>(STEPS_PER_BAR).fill(false)
  for (const note of notes) {
    if (note.note !== pad) continue
    const step = stepOf(note.start, loopBeats) - bar * STEPS_PER_BAR
    if (step >= 0 && step < STEPS_PER_BAR) steps[step] = true
  }
  return steps
}

/** Empties a filled step (every hit of that pad on it) or puts one hit on an empty step, exactly on the grid. */
export function toggleDrumStep(notes: LoopNote[], pad: number, bar: number, step: number, loopBeats: number, velocity = 0.8): LoopNote[] {
  const target = bar * STEPS_PER_BAR + step
  const onStep = (note: LoopNote) => note.note === pad && stepOf(note.start, loopBeats) === target
  if (notes.some(onStep)) return notes.filter((note) => !onStep(note))
  const added: LoopNote = { start: target * STEP_BEATS, duration: STEP_BEATS, note: pad, velocity }
  return [...notes, added].sort((a, b) => a.start - b.start)
}
