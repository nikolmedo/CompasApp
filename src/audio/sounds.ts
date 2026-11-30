export interface OscSpec {
  type: OscillatorType
  /** Semitones relative to the played note. */
  pitch: number
  detune: number
  gain: number
}

export interface InstrumentSpec {
  id: string
  name: string
  category: 'keys' | 'synth' | 'bass' | 'pad'
  /** Octave shift applied to played notes, so basses sit low on the same keys. */
  octave: number
  oscs: OscSpec[]
  /** Optional FM: a modulator at `ratio` times the note, with an index that decays. */
  fm?: { ratio: number; index: number; decay: number }
  filter: { cutoff: number; envAmount: number; decay: number; q: number }
  amp: { attack: number; decay: number; sustain: number; release: number }
  vibrato?: number
}

const osc = (type: OscillatorType, gain: number, pitch = 0, detune = 0): OscSpec => ({ type, pitch, detune, gain })

export const INSTRUMENTS: InstrumentSpec[] = [
  {
    id: 'piano', name: 'Soft Piano', category: 'keys', octave: 0,
    oscs: [osc('triangle', 0.7), osc('sine', 0.25, 12), osc('sawtooth', 0.08, 0, 4)],
    filter: { cutoff: 900, envAmount: 3200, decay: 0.6, q: 0.6 },
    amp: { attack: 0.004, decay: 1.6, sustain: 0.12, release: 0.35 },
  },
  {
    id: 'epiano', name: 'Electric Piano', category: 'keys', octave: 0,
    oscs: [osc('sine', 0.8), osc('sine', 0.12, 12)],
    fm: { ratio: 14, index: 1.6, decay: 0.12 },
    filter: { cutoff: 2400, envAmount: 1800, decay: 0.8, q: 0.4 },
    amp: { attack: 0.004, decay: 2.2, sustain: 0.2, release: 0.4 },
  },
  {
    id: 'organ', name: 'Drawbar Organ', category: 'keys', octave: 0,
    oscs: [osc('sine', 0.5), osc('sine', 0.35, 12), osc('sine', 0.2, 19), osc('sine', 0.12, 24)],
    filter: { cutoff: 5200, envAmount: 0, decay: 0.2, q: 0.3 },
    amp: { attack: 0.012, decay: 0.1, sustain: 0.95, release: 0.08 },
    vibrato: 4,
  },
  {
    id: 'bells', name: 'Glass Bells', category: 'keys', octave: 0,
    oscs: [osc('sine', 0.7), osc('sine', 0.15, 24)],
    fm: { ratio: 3.5, index: 3.2, decay: 0.9 },
    filter: { cutoff: 6000, envAmount: 0, decay: 0.5, q: 0.3 },
    amp: { attack: 0.002, decay: 2.8, sustain: 0.02, release: 1.2 },
  },
  {
    id: 'pluck', name: 'Nylon Pluck', category: 'synth', octave: 0,
    oscs: [osc('sawtooth', 0.5), osc('triangle', 0.4, 0, -6)],
    filter: { cutoff: 500, envAmount: 4200, decay: 0.18, q: 1.2 },
    amp: { attack: 0.002, decay: 0.5, sustain: 0.0, release: 0.25 },
  },
  {
    id: 'lead', name: 'Square Lead', category: 'synth', octave: 0,
    oscs: [osc('square', 0.4), osc('sawtooth', 0.3, 0, 9)],
    filter: { cutoff: 1800, envAmount: 2200, decay: 0.3, q: 2.2 },
    amp: { attack: 0.01, decay: 0.2, sustain: 0.75, release: 0.18 },
    vibrato: 9,
  },
  {
    id: 'brass', name: 'Synth Brass', category: 'synth', octave: 0,
    oscs: [osc('sawtooth', 0.45, 0, -7), osc('sawtooth', 0.45, 0, 7)],
    filter: { cutoff: 600, envAmount: 3000, decay: 0.45, q: 1 },
    amp: { attack: 0.04, decay: 0.3, sustain: 0.8, release: 0.22 },
  },
  {
    id: 'pad', name: 'Warm Pad', category: 'pad', octave: 0,
    oscs: [osc('sawtooth', 0.35, 0, -11), osc('sawtooth', 0.35, 0, 11), osc('sine', 0.3, -12)],
    filter: { cutoff: 900, envAmount: 900, decay: 1.5, q: 0.8 },
    amp: { attack: 0.5, decay: 0.8, sustain: 0.85, release: 1.4 },
  },
  {
    id: 'strings', name: 'String Section', category: 'pad', octave: 0,
    oscs: [osc('sawtooth', 0.4, 0, -8), osc('sawtooth', 0.4, 0, 8), osc('sawtooth', 0.2, 12, 3)],
    filter: { cutoff: 2200, envAmount: 600, decay: 0.8, q: 0.5 },
    amp: { attack: 0.18, decay: 0.4, sustain: 0.9, release: 0.6 },
    vibrato: 5,
  },
  {
    id: 'subbass', name: 'Sub Bass', category: 'bass', octave: -2,
    oscs: [osc('sine', 0.9), osc('triangle', 0.25)],
    filter: { cutoff: 500, envAmount: 300, decay: 0.2, q: 0.5 },
    amp: { attack: 0.006, decay: 0.3, sustain: 0.85, release: 0.12 },
  },
  {
    id: 'pickbass', name: 'Picked Bass', category: 'bass', octave: -2,
    oscs: [osc('sawtooth', 0.6), osc('square', 0.25, 0, 5)],
    filter: { cutoff: 260, envAmount: 2400, decay: 0.16, q: 2.5 },
    amp: { attack: 0.003, decay: 0.5, sustain: 0.35, release: 0.1 },
  },
  {
    id: 'acidbass', name: 'Rubber Bass', category: 'bass', octave: -2,
    oscs: [osc('square', 0.55), osc('sine', 0.4, -12)],
    filter: { cutoff: 180, envAmount: 1500, decay: 0.28, q: 6 },
    amp: { attack: 0.004, decay: 0.4, sustain: 0.5, release: 0.1 },
  },
]

export const instrumentById = (id: string) => INSTRUMENTS.find((i) => i.id === id) ?? INSTRUMENTS[0]

/** A drum hit is a pitched body, a filtered noise burst, or both. */
export interface DrumSpec {
  /** [startHz, endHz, decaySeconds, gain, waveform] */
  tone?: [number, number, number, number, OscillatorType?]
  /** [filterType, frequencyHz, q, decaySeconds, gain] */
  noise?: [BiquadFilterType, number, number, number, number]
  /** Number of noise bursts, for claps. */
  bursts?: number
}

export const PAD_NAMES = [
  'Kick', 'Snare', 'Closed Hat', 'Open Hat', 'Clap', 'Low Tom', 'Rim', 'Shaker',
  'Kick 2', 'Snare 2', 'Ride', 'Crash', 'High Tom', 'Cowbell', 'Conga', 'Perc',
] as const

export const PAD_COLORS = ['#3fd0ff', '#ff4fb8', '#b5f23a', '#ff8a2a', '#3fd0ff', '#ff4fb8', '#b5f23a', '#ff8a2a'] as const

export interface KitSpec {
  id: string
  name: string
  pads: DrumSpec[]
}

export const KITS: KitSpec[] = [
  {
    id: '808', name: 'Boom 808',
    pads: [
      { tone: [160, 38, 0.7, 1] },
      { tone: [220, 170, 0.12, 0.35, 'triangle'], noise: ['highpass', 1500, 0.7, 0.2, 0.5] },
      { noise: ['highpass', 8000, 0.7, 0.05, 0.3] },
      { noise: ['highpass', 7000, 0.7, 0.35, 0.26] },
      { noise: ['bandpass', 1400, 1.4, 0.2, 0.6], bursts: 3 },
      { tone: [130, 70, 0.4, 0.8] },
      { tone: [1700, 1700, 0.03, 0.3, 'square'], noise: ['bandpass', 2400, 5, 0.03, 0.3] },
      { noise: ['highpass', 5500, 0.7, 0.1, 0.18] },
      { tone: [110, 45, 1.1, 1] },
      { tone: [260, 190, 0.1, 0.3, 'triangle'], noise: ['highpass', 2200, 0.7, 0.14, 0.5] },
      { noise: ['bandpass', 9000, 3, 0.5, 0.18], tone: [5200, 5200, 0.4, 0.04, 'square'] },
      { noise: ['highpass', 5000, 0.5, 1.2, 0.3] },
      { tone: [220, 130, 0.3, 0.75] },
      { tone: [800, 800, 0.25, 0.25, 'square'] },
      { tone: [330, 250, 0.2, 0.7] },
      { tone: [1200, 600, 0.08, 0.4, 'triangle'] },
    ],
  },
  {
    id: 'room', name: 'Room Kit',
    pads: [
      { tone: [120, 52, 0.28, 1], noise: ['lowpass', 900, 0.7, 0.03, 0.4] },
      { tone: [190, 150, 0.14, 0.45, 'triangle'], noise: ['bandpass', 2600, 0.6, 0.24, 0.65] },
      { noise: ['highpass', 6500, 1, 0.06, 0.28] },
      { noise: ['highpass', 6000, 1, 0.45, 0.24] },
      { noise: ['bandpass', 1100, 1, 0.24, 0.6], bursts: 4 },
      { tone: [105, 78, 0.5, 0.85], noise: ['lowpass', 600, 0.7, 0.05, 0.2] },
      { tone: [820, 780, 0.05, 0.4, 'triangle'], noise: ['bandpass', 1900, 4, 0.04, 0.35] },
      { noise: ['bandpass', 6500, 2, 0.12, 0.2] },
      { tone: [95, 48, 0.4, 1], noise: ['lowpass', 500, 0.7, 0.04, 0.5] },
      { tone: [210, 170, 0.1, 0.4, 'triangle'], noise: ['bandpass', 3200, 0.8, 0.3, 0.6] },
      { noise: ['bandpass', 7500, 2, 0.8, 0.2], tone: [4100, 4100, 0.6, 0.03, 'square'] },
      { noise: ['highpass', 4000, 0.5, 1.6, 0.32] },
      { tone: [190, 140, 0.4, 0.8], noise: ['lowpass', 900, 0.7, 0.05, 0.2] },
      { tone: [560, 560, 0.3, 0.28, 'square'], noise: ['bandpass', 560, 8, 0.2, 0.2] },
      { tone: [260, 215, 0.28, 0.7] },
      { noise: ['bandpass', 3500, 6, 0.06, 0.5] },
    ],
  },
  {
    id: 'lofi', name: 'Dusty Lo-Fi',
    pads: [
      { tone: [105, 46, 0.35, 0.95, 'triangle'] },
      { tone: [170, 140, 0.1, 0.3, 'triangle'], noise: ['bandpass', 1500, 0.9, 0.16, 0.6] },
      { noise: ['bandpass', 5200, 1.5, 0.04, 0.3] },
      { noise: ['bandpass', 4800, 1.2, 0.26, 0.26] },
      { noise: ['bandpass', 900, 1.6, 0.16, 0.55], bursts: 2 },
      { tone: [115, 80, 0.3, 0.7, 'triangle'] },
      { noise: ['bandpass', 1500, 7, 0.03, 0.5] },
      { noise: ['bandpass', 4200, 2.5, 0.08, 0.2] },
      { tone: [84, 40, 0.5, 0.95, 'triangle'] },
      { noise: ['bandpass', 1100, 1.2, 0.2, 0.7] },
      { noise: ['bandpass', 5600, 4, 0.35, 0.16] },
      { noise: ['bandpass', 3600, 0.8, 0.9, 0.26] },
      { tone: [170, 120, 0.26, 0.7, 'triangle'] },
      { tone: [430, 430, 0.18, 0.2, 'triangle'] },
      { tone: [230, 190, 0.2, 0.6, 'triangle'] },
      { tone: [900, 500, 0.06, 0.3, 'sine'] },
    ],
  },
  {
    id: 'latin', name: 'Latin Percussion',
    pads: [
      { tone: [140, 50, 0.3, 1] },
      { tone: [240, 200, 0.08, 0.4, 'triangle'], noise: ['highpass', 2400, 0.7, 0.12, 0.5] },
      { noise: ['highpass', 9000, 1, 0.04, 0.26] },
      { noise: ['bandpass', 6200, 3, 0.2, 0.22] },
      { noise: ['bandpass', 1700, 2, 0.1, 0.6], bursts: 2 },
      { tone: [180, 150, 0.32, 0.8] },
      { tone: [2300, 2300, 0.04, 0.35, 'triangle'] },
      { noise: ['bandpass', 7200, 3, 0.07, 0.22] },
      { tone: [98, 60, 0.5, 0.9] },
      { tone: [410, 330, 0.12, 0.6, 'triangle'] },
      { tone: [1050, 1050, 0.5, 0.14, 'square'] },
      { noise: ['highpass', 6000, 0.6, 0.7, 0.24] },
      { tone: [300, 250, 0.22, 0.75] },
      { tone: [620, 620, 0.2, 0.3, 'square'] },
      { tone: [235, 195, 0.25, 0.75] },
      { tone: [350, 300, 0.18, 0.7] },
    ],
  },
]

export const kitById = (id: string) => KITS.find((k) => k.id === id) ?? KITS[0]
