/**
 * Generate and Mutate for one Groove track. Pure: they take the song and a random stream (`seededRandom`) and give back
 * a new row of steps, so the caller decides how to store it (one undo step) and tests can pin the output by seed.
 */
import { GROOVE_STEPS, trackLength, type Groove, type GrooveStep } from './groove'
import { SCALES, type ScaleId } from './theory'

export interface GenerateOptions {
  key: number
  scale: ScaleId
  /** Hits per bar as a share of its 16 steps, 0-1. Absent: drums 0.3, synths 5 to 9 hits a bar. */
  density?: number
}

const BAR = 16
/** The notes a generated melody wanders over: C3 to C5, moved to the song's key by the scale's own pitch classes. */
const LOW = 48
const HIGH = 72
export const MUTATE_DEFAULT = 15
/** Velocity change of a mutation, the same 25 of 127 as an accent. */
const VELOCITY_STEP = 25 / 127

type Rng = () => number
type Row = (GrooveStep | null)[]

const pick = (rng: Rng, n: number) => Math.min(n - 1, Math.floor(rng() * n))
const clamp01 = (value: number) => Math.max(0, Math.min(1, value))
const velocityOf = (rng: Rng) => Math.round((0.6 + rng() * 0.3) * 100) / 100

/** `hits` steps spread as evenly as the bar allows (a Euclidean rhythm), then turned by `rotation`. */
function euclid(hits: number, rotation: number): number[] {
  return Array.from({ length: hits }, (_, j) => (Math.floor((j * BAR) / hits) + rotation) % BAR)
}

/** Hit positions of a synth bar: the downbeat always, then random steps that favour the even ones. */
function melodyPositions(count: number, rng: Rng): number[] {
  const chosen = [0]
  while (chosen.length < count) {
    const step = pick(rng, BAR)
    if (chosen.includes(step) || (step % 2 === 1 && rng() < 0.5)) continue
    chosen.push(step)
  }
  return chosen
}

/** Notes of the scale in the melody's range, low to high. */
function scaleNotes(key: number, scale: ScaleId): number[] {
  const classes = new Set(SCALES[scale].map((interval) => (interval + key) % 12))
  return Array.from({ length: HIGH - LOW + 1 }, (_, i) => LOW + i).filter((note) => classes.has(note % 12))
}

function drumBar(from: number, count: number, rng: Rng, row: Row, limit: number) {
  const rotation = pick(rng, BAR)
  for (const at of euclid(count, rotation)) {
    const step = from + at
    if (step >= limit) continue
    // Accents on some downbeats only, so a bar has a pulse without all of it shouting.
    const accent = at % 4 === 0 && rng() < 0.5
    row[step] = { notes: [], velocity: velocityOf(rng), gate: 1, ...(accent ? { accent: true } : {}) }
  }
}

/**
 * A fresh row for one track of a part: Euclidean hits on a drum track, a walk over the song's scale on a synth track.
 * It fills only the steps the track plays (`trackLength`), bar by bar.
 */
export function generateTrack(groove: Groove, part: number, index: number, opts: GenerateOptions, rng: Rng): Row {
  const row: Row = Array.from({ length: GROOVE_STEPS }, () => null)
  const track = groove.tracks[index]
  if (!track) return row
  const limit = trackLength(groove, index, part)
  const pool = scaleNotes(opts.key, opts.scale)
  let degree = pick(rng, pool.length)
  for (let from = 0; from < limit; from += BAR) {
    const count = opts.density === undefined ? undefined : Math.max(0, Math.min(BAR, Math.round(opts.density * BAR)))
    if (track.kind === 'drums') {
      drumBar(from, count ?? Math.round(0.3 * BAR), rng, row, limit)
      continue
    }
    const positions = melodyPositions(Math.max(1, count ?? 5 + pick(rng, 5)), rng).sort((a, b) => a - b)
    for (const at of positions) {
      const step = from + at
      if (step >= limit) continue
      // Mostly stepwise, sometimes a leap of a third, never out of the range.
      const move = [-2, -1, -1, 0, 1, 1, 2][pick(rng, 7)]
      degree = Math.max(0, Math.min(pool.length - 1, degree + move))
      row[step] = { notes: [pool[degree]], velocity: velocityOf(rng), gate: 1 }
    }
  }
  return row
}

/** The note one scale degree up or down, or the same one when the scale has nothing beyond it. */
function shifted(note: number, direction: 1 | -1, key: number, scale: ScaleId): number {
  const classes = new Set(SCALES[scale].map((interval) => (interval + key) % 12))
  for (let next = note + direction; next >= 0 && next <= 127; next += direction) if (classes.has(next % 12)) return next
  return note
}

/**
 * The track's row with `percent` of its hits changed, each one in a single way: its pitch a scale degree up or down
 * (synth only), one step earlier or later where that step is empty, or its velocity by 25/127. Hits are never added or
 * removed. Steps beyond what the track plays are left as they are.
 */
export function mutateTrack(groove: Groove, part: number, index: number, percent: number, opts: GenerateOptions, rng: Rng): Row {
  const row: Row = (groove.parts[part]?.steps[index] ?? []).map((cell) => (cell ? { ...cell, notes: [...cell.notes] } : null))
  while (row.length < GROOVE_STEPS) row.push(null)
  const limit = trackLength(groove, index, part)
  const positions: number[] = []
  for (let i = 0; i < limit; i++) if (row[i]) positions.push(i)
  for (let h = 0; h < positions.length; h++) {
    if (rng() * 100 >= percent) continue
    const at = positions[h]
    const cell = row[at]!
    const kinds = ['velocity', ...(cell.notes.length ? ['pitch'] : []), ...([at - 1, at + 1].some((to) => to >= 0 && to < limit && !row[to]) ? ['move'] : [])]
    const kind = kinds[pick(rng, kinds.length)]
    if (kind === 'pitch') {
      const direction = rng() < 0.5 ? 1 : -1
      let notes = cell.notes.map((note) => shifted(note, direction, opts.key, opts.scale))
      if (notes.every((note, i) => note === cell.notes[i])) notes = cell.notes.map((note) => shifted(note, -direction as 1 | -1, opts.key, opts.scale))
      row[at] = { ...cell, notes: [...new Set(notes)].sort((a, b) => a - b) }
    } else if (kind === 'move') {
      const free = [at - 1, at + 1].filter((to) => to >= 0 && to < limit && !row[to])
      const to = free[pick(rng, free.length)]
      row[to] = cell
      row[at] = null
      positions[h] = to
    } else {
      const up = rng() < 0.5
      const next = clamp01(cell.velocity + (up ? VELOCITY_STEP : -VELOCITY_STEP))
      // Past the end one way, go the other, so a mutation always moves the velocity.
      row[at] = { ...cell, velocity: next === cell.velocity ? clamp01(cell.velocity + (up ? -VELOCITY_STEP : VELOCITY_STEP)) : next }
    }
  }
  return row
}

/** The song with one track's row in a part replaced. */
export function withRow(groove: Groove, index: number, row: Row, part = groove.part): Groove {
  if (!groove.tracks[index] || !groove.parts[part]) return groove
  return { ...groove, parts: groove.parts.map((p, i) => (i === part ? { ...p, steps: p.steps.map((current, t) => (t === index ? row : current)) } : p)) }
}
