/**
 * Knob automation in a Groove song: per part, per track, a lane of points for each automated knob. A point is
 * `[at, value]`, `at` in sixteenths of the part (a quarter of a sixteenth apart at most), `value` 0..1. A lane owns its
 * knob for the whole pass of its part: the value moves in straight lines between points and holds before the first
 * and after the last. Knobs are the seven layer knobs in `grooveKnobs` order: tone, resonance, attack, release,
 * reverb, delay, volume.
 */

import { GROOVE_STEPS, positionAt, type Groove, type GrooveTrack, type PlayMode } from './groove'

export type AutomationLane = [at: number, value: number][]
/** Knob index -> its lane. */
export type TrackLanes = Record<number, AutomationLane>
/** Track id -> its lanes. Keyed by id, not position, so adding or removing other tracks leaves them alone. */
export type PartAutomation = Record<string, TrackLanes>

/** Points per sixteenth a lane can hold. */
export const AUTOMATION_GRID = 4
/**
 * One point per grid point over the longest part (`GROOVE_STEPS`, 64). Written out because `groove.ts` imports this
 * module: in the browser its constants are not initialised yet when this line runs.
 */
export const MAX_LANE_POINTS = 64 * AUTOMATION_GRID
/** The song is saved in local storage beside plugin states, so the whole of its automation is capped. */
export const MAX_SONG_POINTS = 4096
const KNOB_COUNT = 7
/** The knobs the mix moves on the audio clock (reverb, delay, volume). The others shape a note when it is scheduled. */
export const MIX_KNOBS: readonly number[] = [4, 5, 6]

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const quantize = (at: number) => Math.round(at * AUTOMATION_GRID) / AUTOMATION_GRID
const isKnob = (knob: number) => Number.isInteger(knob) && knob >= 0 && knob < KNOB_COUNT

/** A lane's value at a point of its part; null for an empty lane. */
export function laneValue(lane: AutomationLane | undefined, at: number): number | null {
  if (!lane?.length) return null
  if (at <= lane[0][0]) return lane[0][1]
  for (let i = 1; i < lane.length; i++) {
    const [to, end] = lane[i]
    if (at < to) {
      const [from, start] = lane[i - 1]
      return start + ((end - start) * (at - from)) / (to - from)
    }
  }
  return lane[lane.length - 1][1]
}

const lanesOf = (groove: Groove, index: number, part: number): TrackLanes | undefined => {
  const track = groove.tracks[index]
  return track ? groove.parts[part]?.automation?.[track.id] : undefined
}

/** The points a part plays: a part made shorter keeps the points past its end, silent. */
const played = (lane: AutomationLane | undefined, length: number) => lane?.filter(([at]) => at < length)

/** A track's knobs at a point of a part: `base` (its knobs in that part), with every knob that has a lane there following it. */
export function automatedKnobs(groove: Groove, index: number, part: number, at: number, base: number[]): number[] {
  const lanes = lanesOf(groove, index, part)
  if (!lanes) return base
  const length = groove.parts[part].length
  return base.map((value, knob) => laneValue(played(lanes[knob], length), at) ?? value)
}

/** The knobs of a track that have a lane in a part, in knob order. */
export function automatedKnobsOf(groove: Groove, index: number, part: number): number[] {
  const lanes = lanesOf(groove, index, part)
  return lanes ? Object.keys(lanes).map(Number).filter((knob) => lanes[knob]?.length).sort((a, b) => a - b) : []
}

const pointsIn = (automation: PartAutomation | undefined) =>
  Object.values(automation ?? {}).reduce((sum, lanes) => sum + Object.values(lanes).reduce((n, lane) => n + lane.length, 0), 0)
const songPoints = (groove: Groove) => groove.parts.reduce((sum, part) => sum + pointsIn(part.automation), 0)

/** A part's automation with one track's lanes replaced; undefined (no field) once nothing is left. */
function withLanes(automation: PartAutomation | undefined, trackId: string, lanes: TrackLanes | undefined): PartAutomation | undefined {
  const { [trackId]: _old, ...rest } = automation ?? {}
  const kept = lanes && Object.keys(lanes).length ? { ...rest, [trackId]: lanes } : rest
  return Object.keys(kept).length ? kept : undefined
}

function withPartAutomation(groove: Groove, part: number, automation: PartAutomation | undefined): Groove {
  const parts = groove.parts.map((p, i) => {
    if (i !== part) return p
    const { automation: _old, ...rest } = p
    return automation ? { ...rest, automation } : rest
  })
  return { ...groove, parts }
}

/**
 * Writes a knob's value at a point of a part. `from` is where the same turn wrote last in this pass: the points it
 * passed over since then, in (from, at], are erased, so turning over a lane writes over it. Null, or a `from` after
 * `at` (the turn went round the part), starts a new segment. The song comes back unchanged when the point would go
 * over the lane's cap or the song's.
 */
export function writeAutomation(groove: Groove, index: number, knob: number, part: number, from: number | null, at: number, value: number): Groove {
  const track = groove.tracks[index]
  const target = groove.parts[part]
  if (!track || !target || !isKnob(knob) || !finite(at) || !finite(value)) return groove
  // A turn in the last fraction of the part would round onto its end, a point that never plays.
  const point = Math.min(quantize(clamp(at, 0, GROOVE_STEPS)), target.length - 1 / AUTOMATION_GRID)
  const start = from === null || quantize(from) > point ? null : quantize(from)
  const lanes = target.automation?.[track.id] ?? {}
  const lane = lanes[knob] ?? []
  const kept = lane.filter(([t]) => t !== point && (start === null || t <= start || t > point))
  const next = ([...kept, [point, clamp(value, 0, 1)]] as AutomationLane).sort((a, b) => a[0] - b[0])
  if (next.length > MAX_LANE_POINTS || songPoints(groove) - lane.length + next.length > MAX_SONG_POINTS) return groove
  return withPartAutomation(groove, part, withLanes(target.automation, track.id, { ...lanes, [knob]: next }))
}

/** A lane with the points that a straight line through their neighbours already gives dropped. Both ends stay. */
export function thinLane(lane: AutomationLane, tolerance = 1 / 256): AutomationLane {
  if (lane.length <= 2) return lane.map(([at, value]) => [at, value])
  const out: AutomationLane = [lane[0]]
  for (let i = 1; i < lane.length - 1; i++) {
    const [fromAt, fromValue] = out[out.length - 1]
    const [toAt, toValue] = lane[i + 1]
    const [at, value] = lane[i]
    const line = fromValue + ((toValue - fromValue) * (at - fromAt)) / (toAt - fromAt)
    if (Math.abs(line - value) > tolerance) out.push(lane[i])
  }
  out.push(lane[lane.length - 1])
  return out.map(([at, value]) => [at, value])
}

/** Thins the lanes a recording wrote, named by part, track id and knob. */
export function thinAutomation(groove: Groove, lanes: Iterable<{ part: number; track: string; knob: number }>): Groove {
  let next = groove
  for (const { part, track, knob } of lanes) {
    const trackLanes = next.parts[part]?.automation?.[track]
    const lane = trackLanes?.[knob]
    if (!lane) continue
    next = withPartAutomation(next, part, withLanes(next.parts[part].automation, track, { ...trackLanes, [knob]: thinLane(lane) }))
  }
  return next
}

/** Removes a track's lanes in a part, by default the part being edited. */
export function clearAutomation(groove: Groove, index: number, part = groove.part): Groove {
  const track = groove.tracks[index]
  const target = groove.parts[part]
  if (!track || !target?.automation?.[track.id]) return groove
  return withPartAutomation(groove, part, withLanes(target.automation, track.id, undefined))
}

/** A part's automation without a track's lanes: for a track being removed, since its id may be given to a new one. */
export const dropTrackLanes = (automation: PartAutomation | undefined, trackId: string): PartAutomation | undefined =>
  automation?.[trackId] ? withLanes(automation, trackId, undefined) : automation

/** A deep copy, for a part copied from another: from then on each part's lanes are its own. */
export function copyAutomation(automation: PartAutomation | undefined): PartAutomation | undefined {
  if (!automation) return undefined
  return Object.fromEntries(
    Object.entries(automation).map(([id, lanes]) => [id, Object.fromEntries(Object.entries(lanes).map(([knob, lane]) => [knob, lane.map(([at, value]) => [at, value])]))]),
  )
}

/** Where a point of playback falls for automation: its part, the fractional step in that part, and where that pass began. */
export function automationPosition(groove: Groove, absolute: number, mode: PlayMode): { part: number; step: number; passStart: number } {
  const whole = Math.floor(absolute)
  const at = positionAt(groove, whole, mode)
  return { part: at.part, step: at.step + (absolute - whole), passStart: whole - at.step }
}

export interface AutomationSample {
  /** The track's index. */
  track: number
  part: number
  /** Absolute sixteenth since playback started. */
  at: number
  /** The step in its part, a fraction on the grid. */
  step: number
  knob: number
  value: number
}

/**
 * The mix knobs' values to set in the absolute sixteenths [from, to), on the grid: one wherever a lane's value differs
 * from the grid point before it, and one at every pass start of the part, so each pass begins where its lane does
 * whatever played before. Windows that cover a span between them give the same samples as one call over it. Only
 * the part's timeline counts, never a track's own length. A sample less than `lead` sixteenths before another part
 * starts is left out: that part's mix already moves in that early, and the sample would land on top of it.
 */
export function automationSamples(groove: Groove, from: number, to: number, mode: PlayMode, lead = 0): AutomationSample[] {
  const out: AutomationSample[] = []
  if (!groove.parts.some((part) => part.automation)) return out
  // Both edges round the same way, so a grid point on the edge between two windows belongs to exactly one of them.
  const gridIndex = (at: number) => Math.ceil(at * AUTOMATION_GRID - 1e-9)
  for (let q = Math.max(0, gridIndex(from)), end = gridIndex(to); q < end; q++) {
    const at = q / AUTOMATION_GRID
    const { part, step } = automationPosition(groove, at, mode)
    const automation = groove.parts[part].automation
    if (!automation) continue
    const ahead = Math.floor(at + lead)
    if (ahead > Math.floor(at) && positionAt(groove, ahead, mode).part !== part) continue
    const length = groove.parts[part].length
    groove.tracks.forEach((track, index) => {
      const lanes = automation[track.id]
      if (!lanes) return
      for (const knob of MIX_KNOBS) {
        const lane = played(lanes[knob], length)
        const value = laneValue(lane, step)
        if (value === null) continue
        if (step > 0 && laneValue(lane, step - 1 / AUTOMATION_GRID) === value) continue
        out.push({ track: index, part, at, step, knob, value })
      }
    })
  }
  return out
}

/** A saved lane: finite points on the grid inside the longest part, values in range, sorted, one per grid point, capped. */
function validLane(raw: unknown, room: number): AutomationLane {
  if (!Array.isArray(raw)) return []
  const points = new Map<number, number>()
  for (const item of raw) {
    if (!Array.isArray(item) || !finite(item[0]) || !finite(item[1])) continue
    const at = quantize(item[0])
    if (at < 0 || at >= GROOVE_STEPS) continue
    points.set(at, clamp(item[1], 0, 1))
  }
  return [...points].sort((a, b) => a[0] - b[0]).slice(0, Math.min(MAX_LANE_POINTS, room))
}

/**
 * A saved part's automation: lanes of tracks the song has and knobs that exist, cleaned, taking at most `room` points
 * (what the song's cap leaves); undefined when nothing is left.
 */
export function validAutomation(raw: unknown, tracks: GrooveTrack[], room = MAX_SONG_POINTS): PartAutomation | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  let automation: PartAutomation | undefined
  let left = room
  for (const track of tracks) {
    const saved = (raw as Record<string, unknown>)[track.id]
    if (!saved || typeof saved !== 'object') continue
    const lanes: TrackLanes = {}
    for (let knob = 0; knob < KNOB_COUNT; knob++) {
      const lane = validLane((saved as Record<string, unknown>)[knob], left)
      if (lane.length === 0) continue
      lanes[knob] = lane
      left -= lane.length
    }
    automation = withLanes(automation, track.id, lanes)
  }
  return automation
}

/** Points a part's automation holds, so a song's parts can share the cap. */
export const automationPoints = pointsIn
