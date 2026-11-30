import type { LoopNote } from './loop'
import type { ScaleId } from './theory'

/**
 * Starter loops by genre. Each one is described the way a musician would say it
 * (a drum grid, chord symbols, a bass figure, a comping rhythm, a short motif)
 * and `buildPreset` turns that into loop notes. They are generic genre idioms,
 * written for this app, not transcriptions of existing songs.
 */
export interface PresetSpec {
  id: string
  name: string
  /** One line on what makes the style, shown under the name. */
  hint: { es: string; en: string }
  bpm: number
  key: number
  scale: ScaleId
  kit: string
  /** Instruments for the chords, bass and lead layers. */
  sounds: [chords: string, bass: string, lead: string]
  /** Delay of every second subdivision, 0 (straight) to 0.5, in units of `swingUnit`. */
  swing?: number
  /** Subdivision that swings, in beats: 0.5 for eighths, 0.25 for sixteenths. */
  swingUnit?: number
  /** Pad index -> steps. 16 steps per bar; a 32-step string spans two bars. `X` accent, `x` hit, `o` ghost, `.` rest. */
  drums: Record<number, string>
  /** One chord symbol per bar, repeated to fill four bars. */
  chords: string[]
  comp: keyof typeof COMP
  bass: keyof typeof BASS
  lead: keyof typeof LEAD
}

const NOTE_INDEX: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }
const QUALITIES: Record<string, number[]> = {
  '': [0, 4, 7],
  m: [0, 3, 7],
  '7': [0, 4, 7, 10],
  maj7: [0, 4, 7, 11],
  m7: [0, 3, 7, 10],
  m7b5: [0, 3, 6, 10],
  dim: [0, 3, 6],
  sus4: [0, 5, 7],
  '6': [0, 4, 7, 9],
  m9: [0, 3, 7, 10, 14],
  maj9: [0, 4, 7, 11, 14],
  '9': [0, 4, 7, 10, 14],
}

export interface Chord {
  /** Pitch class of the root, 0-11. */
  root: number
  intervals: number[]
}

/** Parses symbols like `C`, `F#m7`, `Bbmaj7`, `G7`. */
export function parseChord(symbol: string): Chord {
  const match = /^([A-G])([#b]?)(.*)$/.exec(symbol)
  if (!match || !(match[3] in QUALITIES)) throw new Error(`Unknown chord: ${symbol}`)
  const accidental = match[2] === '#' ? 1 : match[2] === 'b' ? -1 : 0
  return { root: (NOTE_INDEX[match[1]] + accidental + 12) % 12, intervals: QUALITIES[match[3]] }
}

type Figure = [beat: number, tone: number, beats: number, velocity?: number][]

/** Chord rhythms: when the chord sounds inside a bar. `tone` is unused here. */
const COMP = {
  hold: [[0, 0, 3.8, 0.6]],
  halves: [[0, 0, 1.9, 0.65], [2, 0, 1.9, 0.55]],
  eighths: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5].map((b, i) => [b, 0, 0.42, i % 2 ? 0.5 : 0.68]),
  offbeats: [[0.5, 0, 0.25, 0.7], [1.5, 0, 0.25, 0.7], [2.5, 0, 0.25, 0.7], [3.5, 0, 0.25, 0.7]],
  skank: [[1, 0, 0.3, 0.72], [3, 0, 0.3, 0.72]],
  charleston: [[0, 0, 1.2, 0.6], [1.5, 0, 0.6, 0.55]],
  bossa: [[0, 0, 0.4, 0.6], [1.5, 0, 0.4, 0.55], [3, 0, 0.6, 0.6]],
  funk: [[0.5, 0, 0.2, 0.7], [1.25, 0, 0.2, 0.6], [2.5, 0, 0.2, 0.7], [3.25, 0, 0.2, 0.6], [3.75, 0, 0.2, 0.65]],
  house: [[0, 0, 0.3, 0.7], [0.75, 0, 0.3, 0.6], [1.5, 0, 0.3, 0.7], [2.5, 0, 0.3, 0.65], [3.25, 0, 0.3, 0.6]],
  pushed: [[0, 0, 1.4, 0.65], [1.5, 0, 0.9, 0.6], [2.5, 0, 1.4, 0.6]],
} satisfies Record<string, Figure>

/** Bass figures. `tone` picks a chord tone (0 root, 1 third, 2 fifth, 3 seventh); +10 means an octave up. */
const BASS = {
  root: [[0, 0, 3.6, 0.85]],
  rootFifth: [[0, 0, 1.6, 0.85], [2, 2, 1.6, 0.8]],
  eighths: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5].map((b, i) => [b, 0, 0.42, i % 2 ? 0.7 : 0.88]),
  octaves: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5].map((b, i) => [b, i % 2 ? 10 : 0, 0.4, i % 2 ? 0.7 : 0.85]),
  walk: [[0, 0, 0.9, 0.85], [1, 1, 0.9, 0.75], [2, 2, 0.9, 0.8], [3, 3, 0.9, 0.75]],
  syncop: [[0, 0, 0.4, 0.9], [0.75, 0, 0.2, 0.7], [1.5, 10, 0.2, 0.75], [2.5, 0, 0.4, 0.85], [3, 2, 0.2, 0.7], [3.5, 3, 0.4, 0.8]],
  sub: [[0, 0, 1.4, 0.95], [2.5, 0, 1.2, 0.9]],
  dembow: [[0, 0, 0.7, 0.9], [1.5, 0, 0.4, 0.8], [2, 0, 0.7, 0.9], [3.5, 0, 0.4, 0.8]],
  reggae: [[0, 0, 0.5, 0.9], [1.5, 2, 0.4, 0.8], [2.5, 0, 0.4, 0.85], [3, 1, 0.5, 0.8]],
  bossa: [[0, 0, 1.4, 0.85], [1.5, 2, 0.4, 0.75], [2, 2, 1.4, 0.8], [3.5, 0, 0.4, 0.75]],
  shuffle: [[0, 0, 0.6, 0.88], [0.5, 2, 0.4, 0.7], [1, 3, 0.6, 0.8], [1.5, 2, 0.4, 0.7], [2, 0, 0.6, 0.88], [2.5, 2, 0.4, 0.7], [3, 3, 0.6, 0.8], [3.5, 2, 0.4, 0.7]],
  offbeat: [[0.5, 0, 0.4, 0.85], [1.5, 0, 0.4, 0.85], [2.5, 0, 0.4, 0.85], [3.5, 0, 0.4, 0.85]],
} satisfies Record<string, Figure>

/** Lead motifs, one per bar, following the chord. Same `tone` meaning as the bass. */
const LEAD = {
  none: [],
  call: [[0, 2, 1, 0.75], [1.5, 1, 0.5, 0.65], [2, 0, 1.5, 0.7]],
  answer: [[0.5, 0, 0.5, 0.7], [1, 1, 0.5, 0.7], [1.5, 2, 1, 0.75], [3, 1, 0.75, 0.65]],
  arp: [[0, 0, 0.45, 0.7], [0.5, 1, 0.45, 0.6], [1, 2, 0.45, 0.65], [1.5, 10, 0.45, 0.7], [2, 2, 0.45, 0.6], [2.5, 1, 0.45, 0.6], [3, 0, 0.9, 0.65]],
  sparse: [[1, 2, 1.5, 0.6], [3, 3, 0.9, 0.55]],
  stab: [[0, 12, 0.3, 0.75], [1.5, 11, 0.3, 0.7], [3, 10, 0.5, 0.7]],
  hook: [[0, 1, 0.75, 0.75], [0.75, 2, 0.75, 0.7], [1.5, 10, 1, 0.75], [2.5, 2, 0.5, 0.65], [3, 1, 1, 0.7]],
  swing: [[0, 2, 0.5, 0.7], [0.5, 3, 0.5, 0.6], [1.5, 10, 1, 0.75], [3, 1, 0.5, 0.65], [3.5, 0, 0.5, 0.6]],
} satisfies Record<string, Figure>

const KICK = 0, SNARE = 1, HAT = 2, OPEN = 3, CLAP = 4, RIM = 6, SHAKER = 7, RIDE = 10, COWBELL = 13, CONGA = 14

export const PRESETS: PresetSpec[] = [
  {
    id: 'pop', name: 'Pop', hint: { es: 'Cuatro acordes, bombo en 1 y 3', en: 'Four chords, kick on 1 and 3' },
    bpm: 104, key: 0, scale: 'Maj', kit: 'room', sounds: ['piano', 'pickbass', 'bells'],
    drums: { [KICK]: 'X.......x.x.....', [SNARE]: '....X.......X...', [HAT]: 'x.o.x.o.x.o.x.o.' },
    chords: ['C', 'G', 'Am', 'F'], comp: 'halves', bass: 'rootFifth', lead: 'call',
  },
  {
    id: 'rock', name: 'Rock', hint: { es: 'Corcheas parejas y redoblante fuerte', en: 'Driving eighths and a loud backbeat' },
    bpm: 128, key: 9, scale: 'Aeol', kit: 'room', sounds: ['brass', 'pickbass', 'lead'],
    drums: { [KICK]: 'X.....x.X.x.....', [SNARE]: '....X.......X...', [HAT]: 'x.x.x.x.x.x.x.x.', [11]: 'X...............................' },
    chords: ['Am', 'F', 'C', 'G'], comp: 'eighths', bass: 'eighths', lead: 'answer',
  },
  {
    id: 'jazz', name: 'Jazz Swing', hint: { es: 'Platillo con swing y bajo caminante', en: 'Swung ride and a walking bass' },
    bpm: 132, key: 0, scale: 'Maj', kit: 'room', sounds: ['epiano', 'pickbass', 'bells'], swing: 0.34, swingUnit: 0.5,
    drums: { [RIDE]: 'x...x.x.x...x.x.', [HAT]: '....x.......x...', [KICK]: 'o.......o.......', [SNARE]: '..........o.....................' },
    chords: ['Dm7', 'G7', 'Cmaj7', 'A7'], comp: 'charleston', bass: 'walk', lead: 'swing',
  },
  {
    id: 'bossa', name: 'Bossa Nova', hint: { es: 'Aro sincopado y acordes suaves', en: 'Syncopated rim and soft chords' },
    bpm: 126, key: 5, scale: 'Maj', kit: 'latin', sounds: ['epiano', 'subbass', 'pluck'],
    drums: { [KICK]: 'x..x..x.x..x..x.', [RIM]: 'x..x..x...x..x..', [SHAKER]: 'xoxoxoxoxoxoxoxo' },
    chords: ['Fmaj7', 'G7', 'Gm7', 'C7'], comp: 'bossa', bass: 'bossa', lead: 'sparse',
  },
  {
    id: 'funk', name: 'Funk', hint: { es: 'Semicorcheas, fantasmas y bajo sincopado', en: 'Sixteenths, ghost notes and a syncopated bass' },
    bpm: 102, key: 4, scale: 'Dor', kit: 'room', sounds: ['epiano', 'acidbass', 'brass'],
    drums: { [KICK]: 'X..x..x...x..x..', [SNARE]: '....X..o.o..X..o', [HAT]: 'xxoxxxoxxxoxxxox', [OPEN]: '..............x.' },
    chords: ['Em7', 'Em7', 'A7', 'A7'], comp: 'funk', bass: 'syncop', lead: 'stab',
  },
  {
    id: 'boombap', name: 'Boom Bap', hint: { es: 'Hip-hop clásico con swing', en: 'Classic hip-hop with swing' },
    bpm: 90, key: 2, scale: 'Aeol', kit: 'lofi', sounds: ['epiano', 'subbass', 'bells'], swing: 0.22, swingUnit: 0.25,
    drums: { [KICK]: 'X......x..x.....', [SNARE]: '....X.......X...', [HAT]: 'x.x.x.x.x.x.x.x.', [OPEN]: '..............................x.' },
    chords: ['Dm7', 'Bbmaj7', 'Gm7', 'A7'], comp: 'hold', bass: 'sub', lead: 'sparse',
  },
  {
    id: 'trap', name: 'Trap', hint: { es: 'Sub grave y hi-hats rápidos', en: 'Deep sub and fast hi-hats' },
    bpm: 140, key: 1, scale: 'Aeol', kit: '808', sounds: ['pad', 'subbass', 'bells'],
    drums: { [KICK]: 'X.........x.....X......x..x.....', [CLAP]: '........X.......', [HAT]: 'x.x.x.x.x.xxx.x.x.x.x.x.xxxxx.x.', [OPEN]: '..............................x.' },
    chords: ['C#m', 'A', 'F#m', 'G#m'], comp: 'hold', bass: 'sub', lead: 'arp',
  },
  {
    id: 'lofi', name: 'Lo-Fi', hint: { es: 'Lento, polvoriento y relajado', en: 'Slow, dusty and relaxed' },
    bpm: 78, key: 3, scale: 'Maj', kit: 'lofi', sounds: ['epiano', 'subbass', 'pluck'], swing: 0.26, swingUnit: 0.25,
    drums: { [KICK]: 'X.....x...x.....', [SNARE]: '....x.......x...', [HAT]: 'x.o.x.o.x.o.x.o.' },
    chords: ['Ebmaj7', 'Cm7', 'Abmaj7', 'Bb7'], comp: 'pushed', bass: 'root', lead: 'answer',
  },
  {
    id: 'house', name: 'House', hint: { es: 'Bombo en los cuatro tiempos', en: 'Kick on all four beats' },
    bpm: 124, key: 9, scale: 'Aeol', kit: '808', sounds: ['organ', 'acidbass', 'pluck'],
    drums: { [KICK]: 'X...X...X...X...', [CLAP]: '....X.......X...', [HAT]: '..x...x...x...x.', [SHAKER]: 'o.oxo.oxo.oxo.ox' },
    chords: ['Am7', 'Fmaj7', 'C', 'G'], comp: 'house', bass: 'offbeat', lead: 'stab',
  },
  {
    id: 'techno', name: 'Techno', hint: { es: 'Hipnótico, un solo acorde', en: 'Hypnotic, a single chord' },
    bpm: 132, key: 5, scale: 'Phryg', kit: '808', sounds: ['pad', 'acidbass', 'lead'],
    drums: { [KICK]: 'X...X...X...X...', [HAT]: '..x...x...x...x.', [CLAP]: '....x.......x...', [RIM]: '...x..x....x..x.' },
    chords: ['Fm', 'Fm', 'Fm', 'Gb'], comp: 'offbeats', bass: 'eighths', lead: 'arp',
  },
  {
    id: 'reggae', name: 'Reggae', hint: { es: 'One drop: bombo y aro en el 3', en: 'One drop: kick and rim on beat 3' },
    bpm: 76, key: 7, scale: 'Maj', kit: 'room', sounds: ['organ', 'subbass', 'pluck'],
    drums: { [KICK]: '........X.......', [RIM]: '........X.......', [HAT]: 'x.x.x.x.x.x.x.x.', [OPEN]: '......................x.........' },
    chords: ['G', 'Em', 'C', 'D'], comp: 'skank', bass: 'reggae', lead: 'sparse',
  },
  {
    id: 'reggaeton', name: 'Reggaeton', hint: { es: 'El dembow', en: 'The dembow rhythm' },
    bpm: 94, key: 11, scale: 'Aeol', kit: 'latin', sounds: ['pluck', 'subbass', 'lead'],
    drums: { [KICK]: 'X...X...X...X...', [SNARE]: '...x..x....x..x.', [HAT]: 'x.x.x.x.x.x.x.x.' },
    chords: ['Bm', 'G', 'D', 'A'], comp: 'pushed', bass: 'dembow', lead: 'hook',
  },
  {
    id: 'blues', name: 'Blues Shuffle', hint: { es: 'Tresillos y acordes de séptima', en: 'Triplet feel and seventh chords' },
    bpm: 108, key: 4, scale: 'Blues', kit: 'room', sounds: ['organ', 'pickbass', 'lead'], swing: 0.34, swingUnit: 0.5,
    drums: { [KICK]: 'X.......x.x.....', [SNARE]: '....X.......X...', [HAT]: 'x.x.x.x.x.x.x.x.' },
    chords: ['E7', 'A7', 'E7', 'B7'], comp: 'charleston', bass: 'shuffle', lead: 'swing',
  },
  {
    id: 'rnb', name: 'R&B', hint: { es: 'Acordes con novena y groove lento', en: 'Ninth chords and a slow groove' },
    bpm: 84, key: 8, scale: 'Maj', kit: 'lofi', sounds: ['epiano', 'subbass', 'bells'], swing: 0.18, swingUnit: 0.25,
    drums: { [KICK]: 'X.....x..x......', [CLAP]: '....X.......X...', [HAT]: 'x.xxx.x.x.xxx.x.', [SHAKER]: '..o...o...o...o.' },
    chords: ['Abmaj9', 'Fm9', 'Dbmaj7', 'Eb9'], comp: 'pushed', bass: 'root', lead: 'call',
  },
  {
    id: 'disco', name: 'Disco', hint: { es: 'Bajo en octavas y hi-hat abierto', en: 'Octave bass and open hi-hats' },
    bpm: 118, key: 2, scale: 'Dor', kit: 'room', sounds: ['strings', 'pickbass', 'brass'],
    drums: { [KICK]: 'X...X...X...X...', [SNARE]: '....X.......X...', [HAT]: 'x.x.x.x.x.x.x.x.', [OPEN]: '..x...x...x...x.' },
    chords: ['Dm7', 'G7', 'Cmaj7', 'Am7'], comp: 'offbeats', bass: 'octaves', lead: 'stab',
  },
  {
    id: 'synthwave', name: 'Synthwave', hint: { es: 'Arpegios y bajo en corcheas, años 80', en: 'Arpeggios and eighth-note bass, the 80s' },
    bpm: 100, key: 6, scale: 'Aeol', kit: '808', sounds: ['pad', 'acidbass', 'pluck'],
    drums: { [KICK]: 'X...X...X...X...', [SNARE]: '....X.......X...', [HAT]: 'x.x.x.x.x.x.x.x.', [5]: '............................x.x.' },
    chords: ['F#m', 'D', 'A', 'E'], comp: 'hold', bass: 'eighths', lead: 'arp',
  },
  {
    id: 'afrobeat', name: 'Afrobeat', hint: { es: 'Percusión entrelazada y cencerro', en: 'Interlocking percussion and cowbell' },
    bpm: 108, key: 10, scale: 'Mixo', kit: 'latin', sounds: ['organ', 'pickbass', 'brass'],
    drums: { [KICK]: 'X..x....X.x.....', [SNARE]: '....x..x....x...', [SHAKER]: 'xoxoxoxoxoxoxoxo', [COWBELL]: 'x..x..x...x.x...', [CONGA]: '..x...x..x...xx.' },
    chords: ['Bb7', 'Bb7', 'Eb7', 'Bb7'], comp: 'funk', bass: 'syncop', lead: 'hook',
  },
]

export const PRESET_BARS = 4

export interface BuiltPreset {
  drums: LoopNote[]
  chords: LoopNote[]
  bass: LoopNote[]
  lead: LoopNote[]
}

const STEP_VELOCITY: Record<string, number> = { X: 1, x: 0.82, o: 0.45 }

/** Pitch of a chord tone. Tones 10+ are the same tone an octave higher. */
function tonePitch(chord: Chord, tone: number, base: number): number {
  const octave = tone >= 10 ? 12 : 0
  const index = (tone % 10) % chord.intervals.length
  return base + chord.root + chord.intervals[index] + octave
}

/** Turns a preset description into the notes of its four layers. */
export function buildPreset(spec: PresetSpec): BuiltPreset {
  const beats = PRESET_BARS * 4
  const unit = spec.swingUnit ?? 0.5
  // Swing delays the second half of each pair of subdivisions.
  const swung = (beat: number) => {
    const position = beat / unit
    const offbeat = Math.abs(position - Math.round(position)) < 1e-6 && Math.round(position) % 2 === 1
    return offbeat ? beat + (spec.swing ?? 0) * unit : beat
  }
  const note = (start: number, pitch: number, duration: number, velocity: number): LoopNote => ({
    start: Math.min(beats - 0.01, swung(start)),
    duration,
    note: pitch,
    velocity,
  })

  const drums: LoopNote[] = []
  for (const [pad, pattern] of Object.entries(spec.drums)) {
    for (let step = 0; step < PRESET_BARS * 16; step++) {
      const velocity = STEP_VELOCITY[pattern[step % pattern.length]]
      if (velocity) drums.push(note(step / 4, Number(pad), 0.25, velocity))
    }
  }

  const chords: LoopNote[] = []
  const bass: LoopNote[] = []
  const lead: LoopNote[] = []
  for (let bar = 0; bar < PRESET_BARS; bar++) {
    const chord = parseChord(spec.chords[bar % spec.chords.length])
    const at = bar * 4
    // Chords sit around middle C and the lead above. Bass notes are written in the octave a player
    // uses on the 25 keys: bass instruments already sound two octaves lower than the key played.
    const chordBase = chord.root >= 7 ? 48 : 60
    for (const [beat, , length, velocity = 0.65] of COMP[spec.comp] as Figure) {
      for (const interval of chord.intervals) chords.push(note(at + beat, chordBase + chord.root + interval, length, velocity))
    }
    for (const [beat, tone, length, velocity = 0.85] of BASS[spec.bass] as Figure) {
      bass.push(note(at + beat, tonePitch(chord, tone, 48), length, velocity))
    }
    for (const [beat, tone, length, velocity = 0.7] of LEAD[spec.lead] as Figure) {
      lead.push(note(at + beat, tonePitch(chord, tone, chordBase + 12), length, velocity))
    }
  }
  return { drums, chords, bass, lead }
}

export const presetById = (id: string) => PRESETS.find((preset) => preset.id === id)
