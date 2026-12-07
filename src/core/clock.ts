import { portRole, type PortRole } from './mapping'

/** MIDI clock: 24 pulses per quarter note. */
export const PULSES_PER_BEAT = 24

/** Where the tempo and the transport come from: the app itself, or a MIDI clock coming in. */
export const CLOCK_SOURCES = ['internal', 'follow'] as const
export type ClockSource = (typeof CLOCK_SOURCES)[number]
export const isClockSource = (value: unknown): value is ClockSource => CLOCK_SOURCES.includes(value as ClockSource)

/** Which of the outputs the app's clock (and the MIDI metronome) goes to. `performance` is what the app always did. */
export const CLOCK_OUTPUTS = ['performance', 'din', 'both'] as const
export type ClockOutTo = (typeof CLOCK_OUTPUTS)[number]
export const isClockOutTo = (value: unknown): value is ClockOutTo => CLOCK_OUTPUTS.includes(value as ClockOutTo)

const ROLES: Record<ClockOutTo, readonly PortRole[]> = { performance: ['performance'], din: ['din'], both: ['performance', 'din'] }

/**
 * The outputs the clock goes to, by the role of each port's name. The MPK's control ports never get it; the
 * performance role also covers any other device's port, as it always did.
 */
export function clockPorts<T extends { name: string | null }>(ports: readonly T[], to: ClockOutTo): T[] {
  return ports.filter((port) => ROLES[to].includes(portRole(port.name ?? '')))
}

/** How many pulses the tempo is measured over at most: two beats, long enough to average out jitter, short enough to follow a change. */
const WINDOW = PULSES_PER_BEAT * 2 + 1

/**
 * Tempo from the arrival times (ms) of consecutive clock pulses: the least-squares slope of the last two beats, so the
 * few milliseconds the page and the driver add to each pulse average out and one late pulse barely moves it. Null
 * until a whole beat has arrived.
 */
export function pulseTempo(times: readonly number[]): number | null {
  if (times.length < PULSES_PER_BEAT + 1) return null
  const recent = times.slice(-WINDOW)
  // Each pulse's number from the gaps before it, so a pulse lost on the way counts as one, not as a slower clock.
  const gaps = recent.slice(1).map((t, i) => t - recent[i])
  const median = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)]
  if (!(median > 0)) return null
  const index = [0]
  gaps.forEach((gap) => index.push(index[index.length - 1] + Math.max(1, Math.round(gap / median))))
  const n = recent.length
  const meanIndex = index.reduce((sum, i) => sum + i, 0) / n
  const meanTime = recent.reduce((sum, t) => sum + t, 0) / n
  let num = 0
  let den = 0
  recent.forEach((t, k) => {
    num += (index[k] - meanIndex) * (t - meanTime)
    den += (index[k] - meanIndex) ** 2
  })
  const gap = num / den
  return gap > 0 ? 60_000 / (gap * PULSES_PER_BEAT) : null
}

/**
 * The app's tempo (whole beats per minute) for a measured one, or null to keep the current one. A measurement within
 * 0.6 of the tempo is a wobble, not a change: every change restarts the arpeggiator's run, and the phase lock
 * (`phaseShift`) takes up the fraction.
 */
export function nextTempo(current: number, measured: number): number | null {
  // The app's own range: a clock outside it would otherwise ask for a change on every pulse.
  const tempo = Math.min(240, Math.max(30, measured))
  const next = Math.round(tempo)
  return next !== current && Math.abs(tempo - current) > 0.6 ? next : null
}

/**
 * How far (in beats) to move the transport toward the clock when it is `error` beats ahead of it. Small errors are
 * pulled in a quarter at a time, so the jitter of single pulses does not shake the transport; past a sixteenth the
 * transport jumps, since that is a position change or pulses that were lost, not jitter.
 */
export function phaseShift(error: number): number {
  return Math.abs(error) >= 0.25 ? error : error * 0.25
}

/** OPEN MPK4's metronome notes: the bar and the other beats, on the drum channel. */
export const METRONOME_NOTES = { bar: 76, beat: 77, channel: 10 } as const

/** The metronome note for a beat (beats counted from the loop start, negative during the count-in). */
export function metronomeNote(beat: number): number {
  return ((beat % 4) + 4) % 4 === 0 ? METRONOME_NOTES.bar : METRONOME_NOTES.beat
}

/** The metronome click of a beat as MIDI: a note on and its note off on channel 10. */
export function metronomeMessages(beat: number): { on: number[]; off: number[] } {
  const note = metronomeNote(beat)
  const status = METRONOME_NOTES.channel - 1
  return { on: [0x90 | status, note, 100], off: [0x80 | status, note, 0] }
}
