import { SCALES, type ScaleId } from './theory'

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

export interface ValidatedSong {
  bpm?: number
  bars?: number
  tracks: Track[]
  armed?: string
  key?: number
  scale?: ScaleId
  knobs?: number[]
  quantize?: GridId
}

const VALID_BARS = [1, 2, 4, 8]
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/** Validates and sanitizes an imported `.compas.json` file. Returns null if malformed. */
export function validateSong(raw: unknown): ValidatedSong | null {
  if (!raw || typeof raw !== 'object') return null
  const song = raw as Record<string, unknown>
  if (song.format !== 'compas-song' || !Array.isArray(song.tracks)) return null

  const bars = finite(song.bars) && VALID_BARS.includes(Math.round(song.bars)) ? Math.round(song.bars) : undefined
  const length = (bars ?? 2) * 4

  const tracks: Track[] = []
  for (const item of song.tracks) {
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
      notes.push({
        start: quantizeBeat(note.start, 0, length),
        duration: clamp(note.duration, 0.05, length),
        note: Math.round(clamp(note.note, 0, maxNote)),
        velocity: clamp(note.velocity, 0.01, 1),
      })
    }
    tracks.push({
      id: t.id,
      kind: t.kind,
      sound: t.sound,
      volume: finite(t.volume) ? clamp(t.volume, 0, 1) : 0.8,
      muted: Boolean(t.muted),
      notes,
    })
  }
  if (!tracks.some((t) => t.kind === 'drums') || !tracks.some((t) => t.kind === 'keys')) return null

  const keysIds = new Set(tracks.filter((t) => t.kind === 'keys').map((t) => t.id))
  const result: ValidatedSong = { tracks }
  if (finite(song.bpm)) result.bpm = Math.round(clamp(song.bpm, 30, 240))
  if (bars !== undefined) result.bars = bars
  if (typeof song.armed === 'string' && keysIds.has(song.armed)) result.armed = song.armed
  else result.armed = tracks.find((t) => t.kind === 'keys')!.id
  if (finite(song.key)) result.key = ((Math.round(song.key) % 12) + 12) % 12
  if (typeof song.scale === 'string' && song.scale in SCALES) result.scale = song.scale as ScaleId
  if (Array.isArray(song.knobs) && song.knobs.length === 8 && song.knobs.every(finite)) {
    result.knobs = song.knobs.map((v) => clamp(v, 0, 1))
  }
  if (typeof song.quantize === 'string' && song.quantize in GRIDS) result.quantize = song.quantize as GridId
  return result
}
