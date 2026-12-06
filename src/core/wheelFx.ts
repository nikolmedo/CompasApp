import { DIVISIONS, type Division } from './arp'

/**
 * What the mod wheel does for notes played live on a layer or Groove synth track. `mod` is plain modulation, the
 * default; the others turn the wheel into a performance effect (after the OPEN MPK4's wheel effects). Glide is not
 * here: it needs pitch work in the engine.
 */
export const WHEEL_MODES = ['mod', 'strum', 'swell', 'shimmer', 'density', 'stutter'] as const
export type WheelMode = (typeof WHEEL_MODES)[number]

export const isWheelMode = (value: unknown): value is WheelMode => WHEEL_MODES.includes(value as WheelMode)

/** A track's wheel mode; a missing or unknown one is `mod`, so saves from before this setting load unchanged. */
export const wheelOf = (track: { wheel?: WheelMode }): WheelMode => (isWheelMode(track.wheel) ? track.wheel : 'mod')

/** The wheel (0..127) as 0..n steps: `w * (n + 1) / 128`. */
export const wheelSteps = (wheel: number, n: number) => Math.floor((Math.max(0, Math.min(127, wheel)) * (n + 1)) / 128)

const unit = (wheel: number) => Math.max(0, Math.min(127, wheel)) / 127

export interface StrumNote {
  note: number
  /** Seconds after the chord's attack. */
  delay: number
}

/**
 * Chord notes spread over time: each gap up to a 1/32 note (an eighth of a beat) scaled by the wheel. From wheel 96
 * the strokes alternate: `stroke` counts chords, an odd one goes downward.
 */
export function strumNotes(notes: readonly number[], wheel: number, secondsPerBeat: number, stroke: number): StrumNote[] {
  const ordered = [...notes].sort((a, b) => a - b)
  if (wheel >= 96 && stroke % 2 === 1) ordered.reverse()
  const gap = (secondsPerBeat / 8) * unit(wheel)
  return ordered.map((note, i) => ({ note, delay: i * gap }))
}

/** New notes get softer as the wheel rises: the velocity scale goes from 128/128 down to 85/128. */
export const swellVelocity = (velocity: number, wheel: number) => velocity * ((128 - 43 * unit(wheel)) / 128)

const SWELL_POINTS = 8

/**
 * The volume ramp that follows each attack: 0 to full, quadratic, over up to one bar by the wheel. `at` and `gain`
 * are fractions of the ramp. Null at wheel 0.
 */
export function swellRamp(wheel: number, barSeconds: number): { seconds: number; points: { at: number; gain: number }[] } | null {
  if (wheel <= 0) return null
  const points = Array.from({ length: SWELL_POINTS + 1 }, (_, i) => {
    const at = i / SWELL_POINTS
    return { at, gain: at * at }
  })
  return { seconds: barSeconds * unit(wheel), points }
}

export interface Echo {
  note: number
  velocity: number
  /** Seconds after the attack. */
  delay: number
}

/** Echo intervals: an octave up, a fifth above that, two octaves up. */
const SHIMMER_INTERVALS = [12, 19, 24]

/** Each note gets 1 to 3 echoes (by the wheel) on eighth notes, about 3/4 of its velocity and fading. None at wheel 0. */
export function shimmerEchoes(notes: readonly number[], wheel: number, velocity: number, secondsPerBeat: number): Echo[] {
  const count = wheelSteps(wheel, 3)
  const echoes: Echo[] = []
  for (let i = 0; i < count; i++) {
    for (const note of notes) {
      if (note + SHIMMER_INTERVALS[i] > 127) continue
      echoes.push({ note: note + SHIMMER_INTERVALS[i], velocity: velocity * (0.75 - 0.15 * i), delay: ((i + 1) * secondsPerBeat) / 2 })
    }
  }
  return echoes
}

/** The arpeggiator's division doubled up to twice as the wheel rises, never faster than 1/32. */
export function densityDivision(division: Division, wheel: number): Division {
  const triplet = division.endsWith('T')
  let denominator = Number(division.replace('T', '').split('/')[1])
  denominator = Math.min(32, denominator * 2 ** wheelSteps(wheel, 2))
  const faster = `1/${denominator}${triplet ? 'T' : ''}` as Division
  return DIVISIONS.includes(faster) ? faster : division
}

const STUTTER_SLICES = [1, 0.5, 0.25, 0.125]

/** The restrike slice in beats (1/4, 1/8, 1/16, 1/32 by wheel step), or null while the wheel is down. */
export function stutterBeats(wheel: number): number | null {
  const step = wheelSteps(wheel, 4)
  return step === 0 ? null : STUTTER_SLICES[step - 1]
}
