import { addToAttempt, advanceSequence, evaluateDynamics, tendencyOf, type DynamicsResult, type TimingResult } from './coach'

/** Pure step logic for the lessons. The runner owns timers, audio and the store. */

export interface EchoState {
  /** Phrases completed so far. */
  round: number
  position: number
  /** Empty between a completed phrase and the start of the next one. */
  phrase: number[]
}

export interface EchoOutcome {
  position: number
  round: number
  correct: boolean
  /** 0-1 across all rounds. */
  progress: number
  /** The phrase was just played to its end. */
  done: boolean
  /** That was the last round. */
  passed: boolean
}

/** One key of an echo step. Returns null while no phrase is active, so a stray key never counts as a round. */
export function echoPlay(state: EchoState, note: number, rounds: number): EchoOutcome | null {
  if (state.phrase.length === 0) return null
  const { position, correct } = advanceSequence(state.position, note, state.phrase)
  const done = position >= state.phrase.length
  const round = state.round + (done ? 1 : 0)
  return { position, round, correct, progress: (state.round + position / state.phrase.length) / rounds, done, passed: done && round >= rounds }
}

export interface CountOutcome {
  position: number
  /** Hits of the current soft-and-loud attempt; stays as it was for a plain count. */
  velocities: number[]
  progress: number
  /** The attempt is full but the strength did not vary enough. */
  slip: boolean
  /** Strength of each hit to draw, empty for a plain count. */
  hits: number[]
  dynamics: DynamicsResult | null
  passed: boolean
}

/**
 * One matching hit of a count step. A soft-and-loud step (`velocitySpread` set) is played in attempts
 * of `amount` hits; other count steps just add up.
 */
export function countHit(position: number, velocities: number[], velocity: number, amount: number, velocitySpread?: number): CountOutcome {
  let next = velocities
  let at = position + 1
  if (velocitySpread !== undefined) {
    next = addToAttempt(velocities, velocity, amount)
    at = next.length
  }
  const dynamics = velocitySpread === undefined ? null : evaluateDynamics(next, velocitySpread)
  const complete = at >= amount
  const enoughRange = dynamics === null || dynamics.enough
  return {
    position: at,
    velocities: next,
    progress: Math.min(1, at / amount),
    slip: complete && !enoughRange,
    hits: dynamics ? [...next] : [],
    dynamics,
    passed: complete && enoughRange,
  }
}

/** Joins the per-part timing of a groove: score weighted by targets, offset weighted by matched hits. */
export function mergeTimings(parts: { result: TimingResult; targets: number }[]): TimingResult {
  let weighted = 0
  let targetsTotal = 0
  const merged: TimingResult = { matched: 0, missed: 0, extra: 0, meanOffsetMs: 0, score: 0, tendency: 'steady' }
  for (const { result, targets } of parts) {
    weighted += result.score * targets
    targetsTotal += targets
    merged.matched += result.matched
    merged.missed += result.missed
    merged.extra += result.extra
    merged.meanOffsetMs += result.meanOffsetMs * result.matched
  }
  merged.meanOffsetMs = merged.matched ? merged.meanOffsetMs / merged.matched : 0
  merged.score = targetsTotal ? Math.round(weighted / targetsTotal) : 0
  merged.tendency = tendencyOf(merged.meanOffsetMs)
  return merged
}

/** The current values of every field that any of the setups would change, so they can be put back later. */
export function snapshotFields<T extends object>(state: T, setups: Partial<T>[]): Partial<T> {
  const saved: Partial<T> = {}
  for (const setup of setups) {
    for (const key of Object.keys(setup) as (keyof T)[]) saved[key] = state[key]
  }
  return saved
}
