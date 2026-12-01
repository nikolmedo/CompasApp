export const ARP_MODES = ['Up', 'Dwn', 'Exc', 'Inc', 'Ord', 'Rnd', 'Chor'] as const
export type ArpMode = (typeof ARP_MODES)[number]

export const DIVISIONS = ['1/4', '1/4T', '1/8', '1/8T', '1/16', '1/16T', '1/32', '1/32T'] as const
export type Division = (typeof DIVISIONS)[number]

/** Length of one step in beats (quarter notes). */
export function divisionBeats(division: Division): number {
  const straight = 4 / Number(division.replace('T', '').split('/')[1])
  return division.endsWith('T') ? (straight * 2) / 3 : straight
}

/**
 * Start of step `index` in beats. Swing (50-75) delays every second step by
 * that share of a step pair, so 50 is straight and 66 is a triplet feel.
 */
export function stepStart(index: number, stepBeats: number, swing: number): number {
  const delay = index % 2 === 1 ? ((swing - 50) / 50) * stepBeats : 0
  return index * stepBeats + delay
}

export type StepState = 'on' | 'accent' | 'off'
export interface PatternStep {
  state: StepState
  sustain: boolean
  ratchet: boolean
}

export interface ArpSettings {
  mode: ArpMode
  division: Division
  octaves: number
  swing: number
  gate: number
  mutate: boolean
  mutatePercent: number
  randomPercent: number
  pattern: boolean
  patternStyle: 'Skip' | 'Rest'
  patternLength: 8 | 16
  accentAmount: number
  steps: PatternStep[]
}

export const defaultSteps = (): PatternStep[] =>
  Array.from({ length: 16 }, () => ({ state: 'on' as StepState, sustain: false, ratchet: false }))

export const DEFAULT_ARP: ArpSettings = {
  mode: 'Up',
  division: '1/8',
  octaves: 1,
  swing: 50,
  gate: 50,
  mutate: false,
  mutatePercent: 20,
  randomPercent: 1,
  pattern: false,
  patternStyle: 'Skip',
  patternLength: 16,
  accentAmount: 60,
  steps: defaultSteps(),
}

/** Folds a note by octaves into the valid MIDI range 0-127, keeping its pitch class. */
const clampMidi = (note: number) => {
  while (note > 127) note -= 12
  while (note < 0) note += 12
  return note
}

/** One cycle of the arpeggio for the held notes (given in the order played). */
export function arpCycle(held: number[], mode: ArpMode, octaves: number): number[] {
  if (held.length === 0) return []
  const spread = (notes: number[]) =>
    Array.from({ length: octaves }, (_, octave) => notes.map((n) => clampMidi(n + 12 * octave))).flat()
  if (mode === 'Ord') return spread(held)
  const up = spread([...held].sort((a, b) => a - b))
  if (mode === 'Dwn') return [...up].reverse()
  if (mode === 'Exc') return up.length > 2 ? [...up, ...up.slice(1, -1).reverse()] : up
  if (mode === 'Inc') return [...up, ...[...up].reverse()]
  return up
}

export interface ArpStepEvent {
  notes: number[]
  velocityScale: number
  /** Note length as a multiple of the step length. */
  gate: number
  ratchet: boolean
}

/**
 * Stateful step generator. `random` is injectable so tests are deterministic.
 * Returns null for a silent step.
 */
export class Arpeggiator {
  private cursor = 0

  constructor(private random: () => number = Math.random) {}

  reset() {
    this.cursor = 0
  }

  next(held: number[], settings: ArpSettings, stepIndex: number): ArpStepEvent | null {
    const cycle = arpCycle(held, settings.mode, settings.octaves)
    if (cycle.length === 0) return null

    const step = settings.pattern ? settings.steps[stepIndex % settings.patternLength] : undefined
    if (step?.state === 'off') {
      // Skip drops the note that would have sounded; Rest holds it for the next on step.
      if (settings.patternStyle === 'Skip') this.cursor++
      return null
    }

    let notes: number[]
    if (settings.mode === 'Chor') {
      notes = [...held]
    } else {
      const useRandom = settings.mode === 'Rnd' || this.random() * 100 < settings.randomPercent - 1
      const index = useRandom ? Math.floor(this.random() * cycle.length) : this.cursor % cycle.length
      notes = [cycle[index]]
      this.cursor++
    }
    if (settings.mutate && this.random() * 100 < settings.mutatePercent) notes = notes.map((n) => clampMidi(n + 12))

    return {
      notes,
      velocityScale: step?.state === 'accent' ? 1 + settings.accentAmount / 100 : 1,
      gate: step?.sustain ? 1.1 : settings.gate / 100,
      ratchet: step?.ratchet ?? false,
    }
  }
}
