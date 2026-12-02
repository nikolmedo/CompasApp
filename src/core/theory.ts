export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const
export const SOLFEGE = ['Do', 'Do#', 'Re', 'Re#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si'] as const

/** The 19 scales of the MPK mini IV, keyed by the label its display shows. */
export const SCALES = {
  Chrom: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  Maj: [0, 2, 4, 5, 7, 9, 11],
  Melod: [0, 2, 3, 5, 7, 9, 11],
  Harm: [0, 2, 3, 5, 7, 8, 11],
  'Maj P': [0, 2, 4, 7, 9],
  'Min P': [0, 3, 5, 7, 10],
  Dor: [0, 2, 3, 5, 7, 9, 10],
  Phryg: [0, 1, 3, 5, 7, 8, 10],
  Lydia: [0, 2, 4, 6, 7, 9, 11],
  Mixo: [0, 2, 4, 5, 7, 9, 10],
  Aeol: [0, 2, 3, 5, 7, 8, 10],
  Locr: [0, 1, 3, 5, 6, 8, 10],
  Blues: [0, 3, 5, 6, 7, 10],
  Flmnc: [0, 1, 4, 5, 7, 8, 11],
  Roma: [0, 2, 3, 6, 7, 9, 10],
  Hngar: [0, 2, 3, 6, 7, 8, 11],
  Persn: [0, 1, 4, 5, 6, 8, 11],
  Bebop: [0, 2, 4, 5, 7, 9, 10, 11],
  Whole: [0, 2, 4, 6, 8, 10],
} as const satisfies Record<string, readonly number[]>

export type ScaleId = keyof typeof SCALES
export const SCALE_IDS = Object.keys(SCALES) as ScaleId[]

export const CHORD_TYPES = ['1-3-5', '+7', '+7+9', 'Maj7', 'Min7', 'Dom7'] as const
export type ChordType = (typeof CHORD_TYPES)[number]
export type NonScale = 'Trans' | 'Igno'

const FIXED_CHORDS: Partial<Record<ChordType, number[]>> = {
  Maj7: [0, 4, 7, 11],
  Min7: [0, 3, 7, 10],
  Dom7: [0, 4, 7, 10],
}
const STACK_SIZE: Partial<Record<ChordType, number>> = { '1-3-5': 3, '+7': 4, '+7+9': 5 }

export const pitchClass = (note: number) => ((note % 12) + 12) % 12
export const noteName = (note: number) => NOTE_NAMES[pitchClass(note)]
export const noteLabel = (note: number) => `${noteName(note)}${Math.floor(note / 12) - 1}`
export const midiToFreq = (note: number) => 440 * 2 ** ((note - 69) / 12)

export function scalePitchClasses(key: number, scale: ScaleId): number[] {
  return SCALES[scale].map((interval) => (interval + key) % 12)
}

export function inScale(note: number, key: number, scale: ScaleId): boolean {
  return scalePitchClasses(key, scale).includes(pitchClass(note))
}

/**
 * Applies Scales mode to a played note. Out-of-scale notes move to the closest
 * scale tone (Trans, ties resolve upward) or are dropped (Igno, returns null).
 */
export function snapToScale(note: number, key: number, scale: ScaleId, nonScale: NonScale = 'Trans'): number | null {
  if (inScale(note, key, scale)) return note
  if (nonScale === 'Igno') return null
  for (let distance = 1; distance < 12; distance++) {
    if (inScale(note + distance, key, scale)) return note + distance
    if (inScale(note - distance, key, scale)) return note - distance
  }
  return note
}

export interface ChordSettings {
  type: ChordType
  key: number
  scale: ScaleId
  /** 0 = root position, 1-3 = that many lowest notes moved up an octave. */
  inversion: number
}

/** Notes of the chord a single key plays in Chords mode, lowest first. */
export function chordFor(root: number, settings: ChordSettings): number[] {
  const fixed = FIXED_CHORDS[settings.type]
  let notes: number[]
  if (fixed) {
    notes = fixed.map((interval) => root + interval)
  } else {
    const steps = SCALES[settings.scale]
    const degree = steps.indexOf(pitchClass(root - settings.key) as never)
    if (degree < 0) return [root]
    notes = []
    for (let i = 0; i < (STACK_SIZE[settings.type] ?? 3); i++) {
      const index = degree + 2 * i
      const octave = Math.floor(index / steps.length)
      notes.push(root + steps[index % steps.length] + 12 * octave - steps[degree])
    }
  }
  const inversions = Math.min(settings.inversion, notes.length - 1)
  for (let i = 0; i < inversions; i++) notes.push(notes.shift()! + 12)
  return notes
}

/** Short quality suffix for a root-position chord: '', 'm', 'dim', 'maj7', 'm7'... */
export function chordQuality(notes: number[]): string {
  if (notes.length < 3) return ''
  const [, third, fifth, seventh] = notes.map((n) => n - notes[0])
  let quality = 'sus'
  if (third === 4 && fifth === 7) quality = ''
  else if (third === 3 && fifth === 7) quality = 'm'
  else if (third === 3 && fifth === 6) quality = 'dim'
  else if (third === 4 && fifth === 8) quality = 'aug'
  if (seventh === 11) quality = quality === '' ? 'maj7' : `${quality}(maj7)`
  else if (seventh === 10) quality = quality === 'dim' ? 'm7b5' : `${quality}7`
  else if (seventh === 9 && quality === 'dim') quality = 'dim7'
  return quality
}

export const chordName = (notes: number[]) => noteName(notes[0]) + chordQuality(notes)

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII']

/** Roman numeral of a chord root within a seven-note scale, or '' when it has none. */
export function romanNumeral(notes: number[], key: number, scale: ScaleId): string {
  const steps = SCALES[scale] as readonly number[]
  const degree = steps.indexOf(pitchClass(notes[0] - key))
  if (degree < 0 || steps.length !== 7) return ''
  const quality = chordQuality(notes)
  const minor = quality.startsWith('m') && !quality.startsWith('maj')
  const diminished = quality.startsWith('dim') || quality.includes('b5')
  const numeral = minor || diminished ? ROMAN[degree].toLowerCase() : ROMAN[degree]
  return diminished ? `${numeral}°` : numeral
}

export type ChordRole = 'tonic' | 'subdominant' | 'dominant'

export interface ChordPad {
  notes: number[]
  name: string
  numeral: string
  /** Home (tonic), away (subdominant) or tension (dominant), from the root's distance to the key. */
  role: ChordRole
}

const ROLE_BY_INTERVAL: ChordRole[] = [
  'tonic', 'dominant', 'subdominant', 'tonic', 'tonic', 'subdominant', 'dominant', 'dominant', 'tonic', 'tonic', 'dominant', 'dominant',
]
/** Lowest chord root: the octave below middle C, so the chords sit under a melody. */
const CHORD_PAD_BASE = 48

/**
 * The chord a pad plays in chord pad mode: the scale's degrees in order on pads 1-7, the tonic an octave up on pad 8;
 * triads on bank A (0-7), the same chords with a seventh on bank B (8-15). Stacking thirds needs seven notes,
 * so other scales take the major or natural minor scale that shares their third.
 */
export function chordPad(index: number, key: number, scale: ScaleId): ChordPad {
  const steps: readonly number[] = SCALES[scale]
  const parent: ScaleId = steps.length === 7 ? scale : steps.includes(4) ? 'Maj' : 'Aeol'
  const degrees = SCALES[parent]
  const slot = index % 8
  const root = CHORD_PAD_BASE + key + degrees[slot % 7] + (slot === 7 ? 12 : 0)
  const notes = chordFor(root, { type: index < 8 ? '1-3-5' : '+7', key, scale: parent, inversion: 0 })
  return { notes, name: chordName(notes), numeral: romanNumeral(notes, key, parent), role: ROLE_BY_INTERVAL[pitchClass(root - key)] }
}
