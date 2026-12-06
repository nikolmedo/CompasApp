import { inScale, type ScaleId } from './theory'

// New modes are appended: a saved setting stores the id, so the first seven must keep their names and order.
// DnU down then up without repeating the ends, Cnv converge (outside in), Pnk the top note between each,
// Thm the bottom note between each, Bnc each note then the next, Wlk every scale degree between the held notes.
export const ARP_MODES = ['Up', 'Dwn', 'Exc', 'Inc', 'Ord', 'Rnd', 'Chor', 'DnU', 'Cnv', 'Pnk', 'Thm', 'Bnc', 'Wlk'] as const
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

/** Saved arp settings: unknown modes and divisions fall back to the defaults, every other field is kept as saved. */
export function validArp(saved: unknown): ArpSettings {
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return DEFAULT_ARP
  const fields = saved as Partial<ArpSettings>
  const mode = ARP_MODES.includes(fields.mode as ArpMode) ? fields.mode : DEFAULT_ARP.mode
  const division = DIVISIONS.includes(fields.division as Division) ? fields.division : DEFAULT_ARP.division
  return { ...DEFAULT_ARP, ...fields, mode, division } as ArpSettings
}

/** Folds a note by octaves into the valid MIDI range 0-127, keeping its pitch class. */
const clampMidi = (note: number) => {
  while (note > 127) note -= 12
  while (note < 0) note += 12
  return note
}

/** The key and scale ScaleWalk walks. */
export interface ArpScale {
  key: number
  scale: ScaleId
}

/** Every scale degree from `low` to `high`, both ends included even when they are off the scale. */
function walkScale(low: number, high: number, { key, scale }: ArpScale): number[] {
  const between: number[] = []
  for (let note = low + 1; note < high; note++) if (inScale(note, key, scale)) between.push(note)
  return [low, ...between, high]
}

/**
 * One cycle of the arpeggio for the held notes (given in the order played). Modes that reorder work on the
 * notes of every octave, so two octaves of Pinky put the top of the second octave between each note.
 */
export function arpCycle(held: number[], mode: ArpMode, octaves: number, scale?: ArpScale): number[] {
  if (held.length === 0) return []
  const spread = (notes: number[]) =>
    Array.from({ length: octaves }, (_, octave) => notes.map((n) => clampMidi(n + 12 * octave))).flat()
  if (mode === 'Ord') return spread(held)
  const sorted = [...held].sort((a, b) => a - b)
  const up = spread(sorted)
  if (mode === 'Dwn') return [...up].reverse()
  if (mode === 'Exc') return up.length > 2 ? [...up, ...up.slice(1, -1).reverse()] : up
  if (mode === 'Inc') return [...up, ...[...up].reverse()]
  if (mode === 'DnU') return up.length > 2 ? [...up].reverse().concat(up.slice(1, -1)) : [...up].reverse()
  if (mode === 'Cnv') {
    const out: number[] = []
    for (let lo = 0, hi = up.length - 1; lo <= hi; lo++, hi--) out.push(up[lo], ...(lo < hi ? [up[hi]] : []))
    return out
  }
  if (mode === 'Pnk') return up.length > 1 ? up.slice(0, -1).flatMap((n) => [n, up[up.length - 1]]) : up
  if (mode === 'Thm') return up.length > 1 ? up.slice(1).flatMap((n) => [up[0], n]) : up
  if (mode === 'Bnc') return up.length > 1 ? [up[0], ...up.slice(1).flatMap((n) => [n, n])].slice(0, 2 * up.length - 1) : up
  if (mode === 'Wlk' && scale) {
    const low = sorted[0]
    const high = sorted[sorted.length - 1]
    // One note has nothing to walk between, so it climbs `octaves` octaves of the scale instead.
    if (low === high) return walkScale(low, Math.min(127, low + 12 * octaves), scale)
    return spread(walkScale(low, high, scale))
  }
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

  next(held: number[], settings: ArpSettings, stepIndex: number, scale?: ArpScale): ArpStepEvent | null {
    const cycle = arpCycle(held, settings.mode, settings.octaves, scale)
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
