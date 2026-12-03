import { inScale, pitchClass, type ScaleId } from './theory'
import type { Track } from './loop'

export interface TimingResult {
  matched: number
  missed: number
  extra: number
  /** Mean signed offset of matched hits in ms. Negative = early. */
  meanOffsetMs: number
  /** 0-100. Each target is worth its closeness to the beat; extras cost half a target. */
  score: number
  tendency: 'early' | 'late' | 'steady'
}

/**
 * Compares played hits with target positions (both in beats). A hit matches the
 * nearest unmatched target within the tolerance window.
 */
export function evaluateTiming(hits: number[], targets: number[], bpm: number, toleranceMs = 140): TimingResult {
  const msPerBeat = 60_000 / bpm
  const taken = new Set<number>()
  const offsets: number[] = []
  let extra = 0
  for (const hit of hits) {
    let best = -1
    let bestDistance = Infinity
    targets.forEach((target, index) => {
      const distance = Math.abs(hit - target) * msPerBeat
      if (!taken.has(index) && distance < bestDistance) {
        best = index
        bestDistance = distance
      }
    })
    if (best >= 0 && bestDistance <= toleranceMs) {
      taken.add(best)
      offsets.push((hit - targets[best]) * msPerBeat)
    } else {
      extra++
    }
  }
  const matched = offsets.length
  const meanOffsetMs = matched ? offsets.reduce((sum, o) => sum + o, 0) / matched : 0
  const closeness = offsets.reduce((sum, o) => sum + (1 - Math.abs(o) / toleranceMs / 2), 0)
  const score = targets.length ? Math.max(0, Math.round(((closeness - extra * 0.5) / targets.length) * 100)) : 0
  return { matched, missed: targets.length - matched, extra, meanOffsetMs, score, tendency: tendencyOf(meanOffsetMs) }
}

/** Beyond 25 ms the player is clearly ahead of or behind the beat. */
export function tendencyOf(meanOffsetMs: number): TimingResult['tendency'] {
  return meanOffsetMs < -25 ? 'early' : meanOffsetMs > 25 ? 'late' : 'steady'
}

/**
 * Progress through an ordered list of pitch classes. A wrong note restarts the sequence,
 * but if that note is the first of the sequence it already counts as the start of the next try.
 */
export function advanceSequence(position: number, played: number, sequence: number[]): { position: number; correct: boolean } {
  if (pitchClass(played) === pitchClass(sequence[position])) return { position: position + 1, correct: true }
  return { position: pitchClass(played) === pitchClass(sequence[0]) ? 1 : 0, correct: false }
}

/** True when every wanted pitch class is currently held. */
export function holdsChord(held: Iterable<number>, wanted: number[]): boolean {
  const classes = new Set([...held].map(pitchClass))
  return wanted.every((note) => classes.has(pitchClass(note)))
}

export interface DynamicsResult {
  /** Softest and hardest hit so far, 0-1. */
  softest: number
  hardest: number
  enough: boolean
  /** Every hit arrived at full strength: Full Level is on, or the pads saturate on a normal hit. */
  fullLevel: boolean
}

/** Judges a "play soft and loud" exercise from the velocities played so far (0-1). */
export function evaluateDynamics(velocities: number[], requiredSpread: number): DynamicsResult {
  const softest = Math.min(...velocities)
  const hardest = Math.max(...velocities)
  return {
    softest,
    hardest,
    enough: hardest - softest >= requiredSpread,
    fullLevel: velocities.length >= 3 && softest >= 0.99,
  }
}

/**
 * Adds a hit to the current attempt of `size` hits. A full attempt is finished,
 * so the next hit starts a new one: there is always a way to try again.
 */
export function addToAttempt(attempt: number[], velocity: number, size: number): number[] {
  return attempt.length >= size ? [velocity] : [...attempt, velocity]
}

export interface PlayedNote {
  note: number
  velocity: number
  /** Milliseconds, any monotonic clock. */
  time: number
}

export interface CoachContext {
  recentKeys: PlayedNote[]
  recentPads: PlayedNote[]
  tracks: Track[]
  /** Ids of layers whose instrument is a bass. */
  bassTracks: string[]
  key: number
  scale: ScaleId
  scaleOn: boolean
  chordOn: boolean
  arpOn: boolean
  playing: boolean
  metronome: boolean
  quantizeOn: boolean
  /** Mean absolute distance in ms from the 1/16 grid of the last recorded take, or null. */
  lastTakeOffsetMs: number | null
  deviceConnected: boolean
  lessonsDone: number
  /** Lessons can be turned off in Setup; then no tip points to them. */
  lessonsEnabled: boolean
}

export type TipId =
  | 'startHere'
  | 'startFree'
  | 'tryScale'
  | 'addDrums'
  | 'addBass'
  | 'addChords'
  | 'addMelody'
  | 'useMetronome'
  | 'useQuantize'
  | 'dynamics'
  | 'tryChordMode'
  | 'tryArp'
  | 'moveOctave'
  | 'niceLoop'

export interface Tip {
  id: TipId
  /** Optional app action the tip offers as a one-click shortcut. */
  action?: 'scaleOn' | 'chordOn' | 'arpOn' | 'metronomeOn' | 'quantizeOn' | 'openLessons' | 'armNextTrack'
}

const spread = (values: number[]) => (values.length ? Math.max(...values) - Math.min(...values) : 0)

/**
 * Picks the single most useful next step from what the player has actually done.
 * Order is priority: fix what is getting in the way first, then build the loop up.
 */
export function suggest(ctx: CoachContext): Tip {
  const drums = ctx.tracks.find((track) => track.kind === 'drums')
  const melodic = ctx.tracks.filter((track) => track.kind === 'keys' && track.notes.length > 0)
  const hasDrums = (drums?.notes.length ?? 0) > 0
  const played = ctx.recentKeys.length + ctx.recentPads.length

  if (played === 0 && !hasDrums && melodic.length === 0) {
    if (!ctx.lessonsEnabled) return { id: 'startFree' }
    return { id: 'startHere', action: ctx.lessonsDone === 0 ? 'openLessons' : undefined }
  }

  if (!ctx.scaleOn && !ctx.chordOn && ctx.recentKeys.length >= 12) {
    const outside = ctx.recentKeys.filter((n) => !inScale(n.note, ctx.key, ctx.scale)).length
    if (outside / ctx.recentKeys.length > 0.3) return { id: 'tryScale', action: 'scaleOn' }
  }

  if (ctx.lastTakeOffsetMs !== null && ctx.lastTakeOffsetMs > 45) {
    if (!ctx.metronome) return { id: 'useMetronome', action: 'metronomeOn' }
    if (!ctx.quantizeOn) return { id: 'useQuantize', action: 'quantizeOn' }
  }

  if (!hasDrums) return { id: 'addDrums' }

  if (melodic.length === 0) return { id: ctx.chordOn ? 'addChords' : 'tryChordMode', action: ctx.chordOn ? undefined : 'chordOn' }

  const lowest = Math.min(...melodic.flatMap((track) => track.notes.map((note) => note.note)))
  const hasBass = lowest < 48 || melodic.some((track) => ctx.bassTracks.includes(track.id))
  if (!hasBass) return { id: 'addBass', action: 'armNextTrack' }
  if (melodic.length < 2) return { id: 'addMelody', action: 'armNextTrack' }

  const velocities = [...ctx.recentKeys, ...ctx.recentPads].slice(-24).map((n) => n.velocity)
  if (velocities.length >= 16 && spread(velocities) < 0.15) return { id: 'dynamics' }

  if (ctx.recentKeys.length >= 16 && spread(ctx.recentKeys.map((n) => n.note)) <= 12) return { id: 'moveOctave' }
  if (!ctx.arpOn && melodic.length >= 2) return { id: 'tryArp', action: 'arpOn' }
  return { id: 'niceLoop' }
}
