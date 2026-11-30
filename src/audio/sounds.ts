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
  category: 'keys' | 'guitar' | 'synth' | 'bass' | 'pad'
  /** Octave shift applied to played notes, so basses sit low on the same keys. */
  octave: number
  oscs: OscSpec[]
  /** Optional FM: a modulator at `ratio` times the note, with an index that decays. */
  fm?: { ratio: number; index: number; decay: number }
  filter: { cutoff: number; envAmount: number; decay: number; q: number }
  amp: { attack: number; decay: number; sustain: number; release: number }
  vibrato?: number
  /** Overdrive amount, 0-1: the voice is pushed through a soft clipper, as a guitar amp does. */
  drive?: number
  /** Speaker cabinet after the drive: high-pass and low-pass corner in Hz. */
  cabinet?: [highpassHz: number, lowpassHz: number]
  /** Starts this many semitones high and falls to pitch in the given seconds (808 bass, plucked strings). */
  pitchDrop?: [semitones: number, seconds: number]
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
  {
    id: 'clav', name: 'Clavinet', category: 'keys', octave: 0,
    oscs: [osc('square', 0.5), osc('sawtooth', 0.3, 0, 5)],
    filter: { cutoff: 1100, envAmount: 3800, decay: 0.1, q: 2.6 },
    amp: { attack: 0.002, decay: 0.35, sustain: 0.1, release: 0.07 },
  },
  {
    id: 'vibes', name: 'Vibraphone', category: 'keys', octave: 0,
    oscs: [osc('sine', 0.8), osc('sine', 0.12, 24)],
    fm: { ratio: 4, index: 1.1, decay: 0.35 },
    filter: { cutoff: 5200, envAmount: 0, decay: 0.5, q: 0.3 },
    amp: { attack: 0.003, decay: 2.2, sustain: 0.04, release: 0.9 },
    vibrato: 6,
  },
  {
    id: 'distguitar', name: 'Overdrive Guitar', category: 'guitar', octave: -1,
    oscs: [osc('sawtooth', 0.5, 0, -6), osc('sawtooth', 0.45, 0, 6), osc('square', 0.2, -12)],
    filter: { cutoff: 2400, envAmount: 1400, decay: 0.3, q: 0.9 },
    amp: { attack: 0.003, decay: 0.5, sustain: 0.72, release: 0.09 },
    drive: 0.9, cabinet: [110, 3600],
  },
  {
    id: 'cleanguitar', name: 'Clean Guitar', category: 'guitar', octave: 0,
    oscs: [osc('sawtooth', 0.4), osc('triangle', 0.5, 0, -5)],
    filter: { cutoff: 650, envAmount: 4200, decay: 0.22, q: 1.5 },
    amp: { attack: 0.002, decay: 1.0, sustain: 0.06, release: 0.3 },
    drive: 0.12, cabinet: [130, 5200], pitchDrop: [0.25, 0.03],
  },
  {
    id: 'mutedguitar', name: 'Muted Guitar', category: 'guitar', octave: 0,
    oscs: [osc('square', 0.45), osc('sawtooth', 0.35, 0, 4)],
    filter: { cutoff: 850, envAmount: 3400, decay: 0.05, q: 2 },
    amp: { attack: 0.001, decay: 0.11, sustain: 0, release: 0.04 },
    drive: 0.2, cabinet: [180, 4800],
  },
  {
    id: 'supersaw', name: 'Super Saw', category: 'synth', octave: 0,
    oscs: [osc('sawtooth', 0.26, 0, -19), osc('sawtooth', 0.26, 0, -7), osc('sawtooth', 0.26, 0, 7), osc('sawtooth', 0.26, 0, 19)],
    filter: { cutoff: 2600, envAmount: 2000, decay: 0.4, q: 0.7 },
    amp: { attack: 0.012, decay: 0.3, sustain: 0.82, release: 0.25 },
  },
  {
    id: 'upright', name: 'Upright Bass', category: 'bass', octave: -2,
    oscs: [osc('sine', 0.95), osc('triangle', 0.35), osc('sawtooth', 0.07)],
    filter: { cutoff: 360, envAmount: 1100, decay: 0.1, q: 0.7 },
    amp: { attack: 0.004, decay: 0.6, sustain: 0.14, release: 0.14 },
    pitchDrop: [0.6, 0.04],
  },
  {
    id: 'fingerbass', name: 'Electric Bass', category: 'bass', octave: -2,
    oscs: [osc('triangle', 0.75), osc('sawtooth', 0.28)],
    filter: { cutoff: 430, envAmount: 1500, decay: 0.16, q: 1.1 },
    amp: { attack: 0.004, decay: 0.7, sustain: 0.42, release: 0.1 },
    drive: 0.15,
  },
  {
    id: 'slapbass', name: 'Slap Bass', category: 'bass', octave: -2,
    oscs: [osc('sawtooth', 0.6), osc('square', 0.3, 0, 4)],
    filter: { cutoff: 300, envAmount: 4600, decay: 0.08, q: 3.2 },
    amp: { attack: 0.002, decay: 0.32, sustain: 0.22, release: 0.07 },
    drive: 0.25,
  },
  {
    id: 'sub808', name: '808 Bass', category: 'bass', octave: -2,
    oscs: [osc('sine', 1)],
    filter: { cutoff: 900, envAmount: 0, decay: 0.2, q: 0.4 },
    amp: { attack: 0.002, decay: 1.4, sustain: 0.45, release: 0.3 },
    drive: 0.45, pitchDrop: [12, 0.045],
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
  /**
   * Cymbal body: six square oscillators at inharmonic ratios, high-passed. Noise alone
   * sounds like a hiss; this ring is what makes a hi-hat or a ride sound like metal.
   * [baseHz, highpassHz, decaySeconds, gain]
   */
  metal?: [number, number, number, number]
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
      { metal: [330, 7800, 0.05, 0.34] },
      { metal: [330, 7000, 0.38, 0.3] },
      { noise: ['bandpass', 1400, 1.4, 0.2, 0.6], bursts: 3 },
      { tone: [130, 70, 0.4, 0.8] },
      { tone: [1700, 1700, 0.03, 0.3, 'square'], noise: ['bandpass', 2400, 5, 0.03, 0.3] },
      { noise: ['highpass', 5500, 0.7, 0.1, 0.18] },
      { tone: [110, 45, 1.1, 1] },
      { tone: [260, 190, 0.1, 0.3, 'triangle'], noise: ['highpass', 2200, 0.7, 0.14, 0.5] },
      { metal: [420, 6000, 0.9, 0.2] },
      { metal: [300, 4200, 1.5, 0.3], noise: ['highpass', 5000, 0.5, 1.0, 0.16] },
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
  {
    id: 'rock', name: 'Rock Kit',
    pads: [
      { tone: [165, 46, 0.3, 1], noise: ['lowpass', 2600, 0.7, 0.025, 0.55] },
      { tone: [215, 165, 0.17, 0.6, 'triangle'], noise: ['bandpass', 2900, 0.55, 0.3, 0.85] },
      { metal: [340, 7200, 0.055, 0.34] },
      { metal: [340, 6400, 0.45, 0.3] },
      { noise: ['bandpass', 1200, 1, 0.24, 0.6], bursts: 4 },
      { tone: [118, 72, 0.55, 0.95], noise: ['lowpass', 700, 0.7, 0.04, 0.25] },
      { tone: [880, 820, 0.05, 0.4, 'triangle'], noise: ['bandpass', 2100, 4, 0.04, 0.35] },
      { noise: ['bandpass', 6500, 2, 0.12, 0.2] },
      { tone: [140, 42, 0.42, 1], noise: ['lowpass', 1800, 0.7, 0.03, 0.5] },
      { tone: [240, 190, 0.11, 0.5, 'triangle'], noise: ['bandpass', 3600, 0.8, 0.22, 0.75] },
      { metal: [430, 5600, 1.2, 0.2], tone: [3100, 3100, 0.35, 0.05, 'triangle'] },
      { metal: [290, 3800, 2.0, 0.36], noise: ['highpass', 4500, 0.5, 1.4, 0.2] },
      { tone: [205, 140, 0.42, 0.9], noise: ['lowpass', 1000, 0.7, 0.04, 0.22] },
      { tone: [560, 560, 0.3, 0.28, 'square'], noise: ['bandpass', 560, 8, 0.2, 0.2] },
      { tone: [160, 105, 0.48, 0.9] },
      { metal: [520, 6800, 0.3, 0.24] },
    ],
  },
  {
    id: 'jazz', name: 'Jazz Kit',
    pads: [
      { tone: [98, 58, 0.24, 0.62], noise: ['lowpass', 500, 0.7, 0.03, 0.2] },
      { tone: [185, 165, 0.07, 0.16, 'triangle'], noise: ['bandpass', 3300, 0.5, 0.2, 0.36] },
      { metal: [360, 8200, 0.04, 0.2] },
      { metal: [360, 7000, 0.3, 0.2] },
      { noise: ['bandpass', 2600, 0.6, 0.36, 0.22] },
      { tone: [122, 92, 0.42, 0.7] },
      { tone: [1750, 1750, 0.035, 0.3, 'triangle'], noise: ['bandpass', 2300, 5, 0.03, 0.24] },
      { noise: ['bandpass', 7000, 2.5, 0.08, 0.16] },
      { tone: [84, 50, 0.3, 0.7] },
      { noise: ['bandpass', 3000, 0.6, 0.1, 0.24] },
      { metal: [430, 6200, 1.5, 0.18], tone: [2900, 2900, 0.25, 0.03, 'triangle'] },
      { metal: [310, 4200, 2.2, 0.28] },
      { tone: [190, 150, 0.36, 0.7] },
      { tone: [2900, 2900, 0.55, 0.14, 'triangle'], metal: [470, 7000, 0.7, 0.08] },
      { tone: [240, 205, 0.26, 0.6] },
      { metal: [520, 7600, 0.22, 0.16] },
    ],
  },
]

export const kitById = (id: string) => KITS.find((k) => k.id === id) ?? KITS[0]
