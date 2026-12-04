import { PAD_KIND_COLORS, type PadKind } from '../core/display'
import { isPluginSound, pluginOf, type PluginInfo } from '../core/plugins'
import { isUserSound } from '../core/userSounds'
import { userPadHit, userRelease, userSoundInfo } from './userSounds'

export interface OscSpec {
  type: OscillatorType
  /** Semitones relative to the played note. */
  pitch: number
  detune: number
  gain: number
}

/** Picker groups, in display order. */
export const CATEGORIES = ['keys', 'guitar', 'bass', 'synth', 'pad', 'winds', 'voice', 'fx'] as const

export interface InstrumentSpec {
  id: string
  name: string
  category: (typeof CATEGORIES)[number]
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
  /**
   * Starts this many semitones away and glides to pitch in the given seconds: positive falls
   * (808 bass, plucked strings, zaps), negative rises (risers).
   */
  pitchDrop?: [semitones: number, seconds: number]
  /** Band-passed noise under the tone, following the same envelope: the air in a flute or a sax. */
  breath?: [bandpassHz: number, q: number, gain: number]
  /** Vowel resonances the oscillators pass through instead of going straight to the filter. */
  formants?: [hz: number, q: number, gain: number][]
  /** Chorus depth in cents: alternate oscillators drift against each other. */
  chorus?: number
  /** Volume wobble: rate in Hz and depth 0-1, like an amp's tremolo or a rotary organ speaker. */
  tremolo?: [rateHz: number, depth: number]
  /** Swirl of a phaser pedal: notches sweeping through the sound, rate in Hz and depth 0-1. */
  phaser?: [rateHz: number, depth: number]
  /** Auto-wah: the tone filter sweeps up and down by this many octaves, rate in Hz. */
  wah?: [rateHz: number, octaves: number]
  /** Bitcrusher: the voice is reduced to this many bits (2-8), for lo-fi and chip sounds. */
  crush?: number  /**
   * Plays the recordings of the sample bank with this instrument's id (src/audio/sampleBanks.ts)
   * instead of the oscillators, which stay as the sound while the recordings load. `gain` evens
   * out the level against the other sounds; `release` is the fade after the key is let go, in seconds.
   */
  sampled?: { gain: number; release: number }
}

const osc = (type: OscillatorType, gain: number, pitch = 0, detune = 0): OscSpec => ({ type, pitch, detune, gain })

export const INSTRUMENTS: InstrumentSpec[] = [
  {
    id: 'piano', name: 'Grand Piano', category: 'keys', octave: 0,
    oscs: [osc('triangle', 0.7), osc('sine', 0.25, 12), osc('sawtooth', 0.08, 0, 4)],
    filter: { cutoff: 900, envAmount: 3200, decay: 0.6, q: 0.6 },
    amp: { attack: 0.004, decay: 1.6, sustain: 0.12, release: 0.35 },
    sampled: { gain: 1.4, release: 0.45 },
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
    sampled: { gain: 3.5, release: 0.5 },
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
    sampled: { gain: 0.8, release: 0.7 },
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
    sampled: { gain: 2.0, release: 0.25 },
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
  {
    id: 'flute', name: 'Flute', category: 'winds', octave: 1,
    oscs: [osc('sine', 0.8), osc('triangle', 0.18, 12)],
    filter: { cutoff: 2600, envAmount: 600, decay: 0.2, q: 0.5 },
    amp: { attack: 0.07, decay: 0.3, sustain: 0.85, release: 0.15 },
    sampled: { gain: 1.4, release: 0.25 },
    vibrato: 7, breath: [2400, 1.2, 0.35],
  },
  {
    id: 'panflute', name: 'Pan Flute', category: 'winds', octave: 0,
    oscs: [osc('sine', 0.85), osc('sine', 0.08, 19)],
    filter: { cutoff: 1900, envAmount: 900, decay: 0.12, q: 0.5 },
    amp: { attack: 0.03, decay: 0.6, sustain: 0.6, release: 0.3 },
    vibrato: 4, breath: [1600, 0.8, 0.6],
  },
  {
    id: 'sax', name: 'Tenor Sax', category: 'winds', octave: 0,
    oscs: [osc('sawtooth', 0.5), osc('square', 0.22, 0, 6)],
    filter: { cutoff: 1100, envAmount: 1600, decay: 0.25, q: 1.6 },
    amp: { attack: 0.035, decay: 0.3, sustain: 0.8, release: 0.12 },
    sampled: { gain: 0.8, release: 0.2 },
    vibrato: 10, drive: 0.3, breath: [3000, 1.5, 0.2],
  },
  {
    id: 'clarinet', name: 'Clarinet', category: 'winds', octave: 0,
    oscs: [osc('square', 0.55), osc('sine', 0.2, 19)],
    filter: { cutoff: 1500, envAmount: 500, decay: 0.2, q: 0.8 },
    amp: { attack: 0.05, decay: 0.3, sustain: 0.85, release: 0.1 },
    sampled: { gain: 1.0, release: 0.2 },
    vibrato: 3, breath: [2000, 1, 0.12],
  },
  {
    id: 'trumpet', name: 'Trumpet', category: 'winds', octave: 0,
    oscs: [osc('sawtooth', 0.55), osc('sawtooth', 0.2, 12, 4)],
    filter: { cutoff: 900, envAmount: 3400, decay: 0.12, q: 1.2 },
    amp: { attack: 0.025, decay: 0.25, sustain: 0.78, release: 0.1 },
    sampled: { gain: 1.05, release: 0.2 },
    vibrato: 6, drive: 0.2, pitchDrop: [-0.6, 0.05],
  },
  {
    id: 'choiraah', name: 'Choir Aah', category: 'voice', octave: 0,
    oscs: [osc('sawtooth', 0.35, 0, -9), osc('sawtooth', 0.35, 0, 9), osc('sawtooth', 0.25)],
    formants: [[800, 6, 3], [1150, 7, 2], [2900, 9, 1.2]],
    filter: { cutoff: 4200, envAmount: 0, decay: 0.5, q: 0.4 },
    amp: { attack: 0.3, decay: 0.5, sustain: 0.9, release: 0.9 },
    vibrato: 5, breath: [3200, 1, 0.08],
  },
  {
    id: 'choirooh', name: 'Choir Ooh', category: 'voice', octave: 0,
    oscs: [osc('sawtooth', 0.35, 0, -8), osc('sawtooth', 0.35, 0, 8), osc('triangle', 0.4)],
    formants: [[320, 6, 3.5], [800, 7, 1.6], [2500, 9, 0.6]],
    filter: { cutoff: 3000, envAmount: 0, decay: 0.5, q: 0.4 },
    amp: { attack: 0.35, decay: 0.5, sustain: 0.9, release: 1 },
    vibrato: 5,
  },
  {
    id: 'voxpad', name: 'Vox Pad', category: 'voice', octave: 0,
    oscs: [osc('sawtooth', 0.3, 0, -14), osc('sawtooth', 0.3, 0, 14), osc('sawtooth', 0.2, 12)],
    formants: [[500, 4, 2.5], [1500, 5, 1.6], [2600, 7, 0.8]],
    filter: { cutoff: 3600, envAmount: 0, decay: 0.5, q: 0.4 },
    amp: { attack: 0.6, decay: 0.8, sustain: 0.9, release: 1.6 },
    chorus: 12,
  },
  {
    id: 'chorusepiano', name: 'Chorus E-Piano', category: 'keys', octave: 0,
    oscs: [osc('sine', 0.55, 0, -5), osc('sine', 0.55, 0, 5), osc('sine', 0.1, 12)],
    fm: { ratio: 14, index: 1.4, decay: 0.12 },
    filter: { cutoff: 2400, envAmount: 1600, decay: 0.8, q: 0.4 },
    amp: { attack: 0.004, decay: 2.2, sustain: 0.2, release: 0.45 },
    chorus: 14,
  },
  {
    id: 'chorusguitar', name: 'Chorus Guitar', category: 'guitar', octave: 0,
    oscs: [osc('sawtooth', 0.3, 0, -4), osc('sawtooth', 0.3, 0, 4), osc('triangle', 0.4, 0, -3)],
    filter: { cutoff: 700, envAmount: 4000, decay: 0.22, q: 1.4 },
    amp: { attack: 0.002, decay: 1.1, sustain: 0.08, release: 0.35 },
    drive: 0.1, cabinet: [140, 5600], pitchDrop: [0.25, 0.03], chorus: 16,
  },
  {
    id: 'chorusstrings', name: 'Chorus Strings', category: 'pad', octave: 0,
    oscs: [osc('sawtooth', 0.35, 0, -6), osc('sawtooth', 0.35, 0, 6), osc('sawtooth', 0.18, 12, -4), osc('sawtooth', 0.18, 12, 4)],
    filter: { cutoff: 2000, envAmount: 500, decay: 0.8, q: 0.5 },
    amp: { attack: 0.25, decay: 0.5, sustain: 0.88, release: 0.8 },
    chorus: 18,
  },
  {
    id: 'laser', name: 'Laser Zap', category: 'fx', octave: 1,
    oscs: [osc('square', 0.4), osc('sawtooth', 0.3, 7)],
    filter: { cutoff: 2500, envAmount: 3000, decay: 0.15, q: 4 },
    amp: { attack: 0.001, decay: 0.25, sustain: 0, release: 0.08 },
    pitchDrop: [24, 0.18],
  },
  {
    id: 'riser', name: 'Riser', category: 'fx', octave: 0,
    oscs: [osc('sawtooth', 0.35, 0, -12), osc('sawtooth', 0.35, 0, 12)],
    filter: { cutoff: 300, envAmount: 0, decay: 1, q: 3 },
    amp: { attack: 1.2, decay: 0.5, sustain: 0.9, release: 0.3 },
    pitchDrop: [-12, 1.6], breath: [4000, 0.6, 0.25], chorus: 20,
  },
  {
    id: 'divebomb', name: 'Dive Bomb', category: 'fx', octave: 0,
    oscs: [osc('sawtooth', 0.45), osc('square', 0.25, -12)],
    filter: { cutoff: 1800, envAmount: 2400, decay: 0.8, q: 2 },
    amp: { attack: 0.005, decay: 1.4, sustain: 0.3, release: 0.4 },
    drive: 0.5, pitchDrop: [12, 0.9],
  },
  {
    id: 'scifi', name: 'Sci-Fi Bleep', category: 'fx', octave: 1,
    oscs: [osc('sine', 0.7), osc('square', 0.15, 12)],
    fm: { ratio: 1.41, index: 6, decay: 0.4 },
    filter: { cutoff: 4000, envAmount: 2000, decay: 0.3, q: 2 },
    amp: { attack: 0.002, decay: 0.5, sustain: 0.25, release: 0.3 },
    vibrato: 30,
  },
  {
    id: 'wind', name: 'Wind', category: 'fx', octave: 0,
    oscs: [osc('sine', 0.05)],
    filter: { cutoff: 2200, envAmount: 0, decay: 1, q: 0.5 },
    amp: { attack: 0.8, decay: 1, sustain: 0.9, release: 1.5 },
    breath: [900, 6, 2.2],
  },
  // Effect patches: the sound and its pedal come together, as in a hardware preset.
  {
    id: 'tremoloep', name: 'Tremolo E-Piano', category: 'keys', octave: 0,
    oscs: [osc('sine', 0.8), osc('sine', 0.12, 12)],
    fm: { ratio: 14, index: 1.4, decay: 0.12 },
    filter: { cutoff: 2200, envAmount: 1600, decay: 0.8, q: 0.4 },
    amp: { attack: 0.004, decay: 2.4, sustain: 0.25, release: 0.45 },
    tremolo: [4.8, 0.55],
  },
  {
    id: 'rockorgan', name: 'Rock Organ', category: 'keys', octave: 0,
    oscs: [osc('sine', 0.45), osc('sine', 0.35, 12), osc('sine', 0.25, 19), osc('square', 0.06, 24)],
    filter: { cutoff: 4200, envAmount: 800, decay: 0.08, q: 0.4 },
    amp: { attack: 0.006, decay: 0.1, sustain: 0.95, release: 0.08 },
    drive: 0.3,
    cabinet: [90, 5200],
    tremolo: [6.6, 0.3],
  },
  {
    id: 'lofikeys', name: 'Lo-Fi Keys', category: 'keys', octave: 0,
    oscs: [osc('triangle', 0.65), osc('sine', 0.3, 12)],
    filter: { cutoff: 1400, envAmount: 1200, decay: 0.5, q: 0.5 },
    amp: { attack: 0.005, decay: 1.4, sustain: 0.15, release: 0.4 },
    crush: 6,
    cabinet: [180, 4200],
    vibrato: 3,
  },
  {
    id: 'harpsichord', name: 'Harpsichord', category: 'keys', octave: 0,
    oscs: [osc('sawtooth', 0.45), osc('square', 0.2, 12, 3)],
    filter: { cutoff: 2600, envAmount: 5200, decay: 0.12, q: 1.4 },
    amp: { attack: 0.001, decay: 0.9, sustain: 0.0, release: 0.2 },
    sampled: { gain: 1.1, release: 0.3 },
  },
  {
    id: 'wahguitar', name: 'Wah Guitar', category: 'guitar', octave: -1,
    oscs: [osc('sawtooth', 0.5, 0, -4), osc('sawtooth', 0.4, 0, 4)],
    filter: { cutoff: 700, envAmount: 900, decay: 0.2, q: 7 },
    amp: { attack: 0.003, decay: 0.6, sustain: 0.4, release: 0.15 },
    pitchDrop: [0.4, 0.03],
    drive: 0.25,
    cabinet: [100, 4800],
    wah: [2.2, 1.6],
  },
  {
    id: 'fatbass', name: 'Fat Mono Bass', category: 'bass', octave: -2,
    oscs: [osc('sawtooth', 0.4, 0, -6), osc('sawtooth', 0.4, 0, 6), osc('square', 0.3, -12)],
    filter: { cutoff: 200, envAmount: 2600, decay: 0.22, q: 4 },
    amp: { attack: 0.003, decay: 0.4, sustain: 0.65, release: 0.1 },
    drive: 0.15,
  },
  {
    id: 'reesebass', name: 'Reese Bass', category: 'bass', octave: -2,
    oscs: [osc('sawtooth', 0.45, 0, -18), osc('sawtooth', 0.45, 0, 18), osc('sine', 0.35, -12)],
    filter: { cutoff: 650, envAmount: 300, decay: 0.4, q: 1.2 },
    amp: { attack: 0.01, decay: 0.3, sustain: 0.9, release: 0.15 },
    phaser: [0.25, 0.8],
  },
  {
    id: 'polysynth', name: 'Poly Synth', category: 'synth', octave: 0,
    oscs: [osc('sawtooth', 0.4, 0, -5), osc('square', 0.3, 0, 5), osc('sawtooth', 0.15, 12)],
    filter: { cutoff: 900, envAmount: 2600, decay: 0.4, q: 1.6 },
    amp: { attack: 0.01, decay: 0.6, sustain: 0.6, release: 0.35 },
    chorus: 10,
  },
  {
    id: 'wahsynth', name: 'Wah Synth', category: 'synth', octave: 0,
    oscs: [osc('sawtooth', 0.5), osc('sawtooth', 0.35, 0, 7)],
    filter: { cutoff: 600, envAmount: 400, decay: 0.3, q: 8 },
    amp: { attack: 0.008, decay: 0.3, sustain: 0.8, release: 0.2 },
    wah: [3, 2],
  },
  {
    id: 'chiplead', name: 'Chip Lead', category: 'synth', octave: 0,
    oscs: [osc('square', 0.5)],
    filter: { cutoff: 9000, envAmount: 0, decay: 0.2, q: 0.3 },
    amp: { attack: 0.002, decay: 0.15, sustain: 0.7, release: 0.06 },
    crush: 4,
    vibrato: 12,
  },
  {
    id: 'phaserpad', name: 'Phaser Pad', category: 'pad', octave: 0,
    oscs: [osc('sawtooth', 0.35, 0, -9), osc('sawtooth', 0.35, 0, 9), osc('triangle', 0.25, -12)],
    filter: { cutoff: 1600, envAmount: 600, decay: 1.2, q: 0.7 },
    amp: { attack: 0.6, decay: 0.8, sustain: 0.85, release: 1.6 },
    phaser: [0.18, 1],
  },
  {
    id: 'sweeppad', name: 'Sweep Pad', category: 'pad', octave: 0,
    oscs: [osc('sawtooth', 0.35, 0, -12), osc('sawtooth', 0.35, 0, 12), osc('square', 0.15, 12)],
    filter: { cutoff: 700, envAmount: 0, decay: 1, q: 3 },
    amp: { attack: 0.8, decay: 1, sustain: 0.9, release: 2 },
    wah: [0.09, 2.5],
  },
  {
    id: 'glasspad', name: 'Glass Pad', category: 'pad', octave: 0,
    oscs: [osc('sine', 0.6), osc('sine', 0.25, 12, 6)],
    fm: { ratio: 2, index: 1.2, decay: 1.5 },
    filter: { cutoff: 4200, envAmount: 0, decay: 1, q: 0.4 },
    amp: { attack: 0.7, decay: 1.2, sustain: 0.8, release: 2.2 },
    chorus: 7,
  },
  {
    id: 'marimba', name: 'Marimba', category: 'keys', octave: 0,
    oscs: [osc('sine', 0.85), osc('sine', 0.1, 24)],
    fm: { ratio: 4, index: 0.6, decay: 0.12 },
    filter: { cutoff: 3000, envAmount: 0, decay: 0.3, q: 0.3 },
    amp: { attack: 0.002, decay: 0.7, sustain: 0, release: 0.3 },
    sampled: { gain: 1.6, release: 0.4 },
  },
  {
    id: 'glockenspiel', name: 'Glockenspiel', category: 'keys', octave: 1,
    oscs: [osc('sine', 0.7), osc('sine', 0.2, 24)],
    fm: { ratio: 2.8, index: 1.5, decay: 0.4 },
    filter: { cutoff: 9000, envAmount: 0, decay: 0.5, q: 0.3 },
    amp: { attack: 0.001, decay: 1.8, sustain: 0, release: 0.8 },
    sampled: { gain: 2.0, release: 0.6 },
  },
  {
    id: 'kalimba', name: 'Kalimba', category: 'keys', octave: 0,
    oscs: [osc('sine', 0.8), osc('triangle', 0.15, 12)],
    fm: { ratio: 5.4, index: 0.8, decay: 0.08 },
    filter: { cutoff: 3500, envAmount: 0, decay: 0.3, q: 0.3 },
    amp: { attack: 0.002, decay: 1.1, sustain: 0, release: 0.4 },
    sampled: { gain: 2.2, release: 0.4 },
  },
  {
    id: 'harp', name: 'Concert Harp', category: 'pad', octave: 0,
    oscs: [osc('triangle', 0.7), osc('sine', 0.2, 12)],
    filter: { cutoff: 1800, envAmount: 2400, decay: 0.3, q: 0.6 },
    amp: { attack: 0.002, decay: 1.8, sustain: 0, release: 0.8 },
    sampled: { gain: 2.4, release: 0.9 },
  },
  {
    id: 'pizzicato', name: 'Pizzicato Strings', category: 'pad', octave: 0,
    oscs: [osc('sawtooth', 0.4), osc('triangle', 0.4)],
    filter: { cutoff: 700, envAmount: 2600, decay: 0.12, q: 0.8 },
    amp: { attack: 0.002, decay: 0.35, sustain: 0, release: 0.15 },
    sampled: { gain: 1.6, release: 0.2 },
  },
  {
    id: 'frenchhorn', name: 'French Horn', category: 'winds', octave: -1,
    oscs: [osc('sawtooth', 0.4, 0, -4), osc('triangle', 0.5)],
    filter: { cutoff: 700, envAmount: 900, decay: 0.3, q: 0.7 },
    amp: { attack: 0.06, decay: 0.3, sustain: 0.85, release: 0.25 },
    vibrato: 3,
    sampled: { gain: 0.7, release: 0.3 },
  },
]

/**
 * An instrument from the player's sound folder: the recordings named by its own file, with the first instrument's
 * patch while they load (or when they cannot), as the bundled recordings do.
 */
function userInstrument(id: string): InstrumentSpec | undefined {
  const info = userSoundInfo(id)
  if (!info || info.kind === 'kit') return undefined
  return { ...INSTRUMENTS[0], id, name: info.name, octave: 0, sampled: { gain: 1.4, release: userRelease(id) ?? 0.25 } }
}

export const instrumentById = (id: string): InstrumentSpec =>
  (isUserSound(id) ? userInstrument(id) : INSTRUMENTS.find((i) => i.id === id)) ?? INSTRUMENTS[0]

/** Brightness, resonance, attack, tail, reverb and delay, in knob order (0-1, 0.5 brightness and tail leave the patch as designed). */
export type SoundSettings = [tone: number, resonance: number, attack: number, release: number, reverb: number, delay: number]

/** Where each instrument sounds best; picking a sound sets the layer's knobs to it. Basses dry, pads and choirs in a room. */
const SOUND_SETTINGS: Record<string, SoundSettings> = {
  piano: [0.5, 0, 0, 0.5, 0.28, 0.05],
  epiano: [0.48, 0, 0, 0.5, 0.22, 0.12],
  organ: [0.5, 0, 0, 0.45, 0.18, 0],
  bells: [0.55, 0, 0, 0.6, 0.4, 0.25],
  pluck: [0.5, 0.1, 0, 0.45, 0.2, 0.3],
  lead: [0.5, 0.1, 0, 0.45, 0.2, 0.28],
  brass: [0.5, 0.05, 0, 0.5, 0.22, 0.08],
  pad: [0.45, 0, 0.15, 0.65, 0.5, 0.15],
  strings: [0.5, 0, 0.05, 0.6, 0.42, 0.05],
  subbass: [0.45, 0, 0, 0.4, 0, 0],
  pickbass: [0.5, 0.05, 0, 0.4, 0.04, 0],
  acidbass: [0.5, 0.25, 0, 0.4, 0.05, 0.1],
  clav: [0.5, 0.05, 0, 0.45, 0.15, 0.08],
  vibes: [0.5, 0, 0, 0.6, 0.35, 0.15],
  distguitar: [0.5, 0, 0, 0.45, 0.18, 0.1],
  cleanguitar: [0.5, 0, 0, 0.5, 0.25, 0.15],
  mutedguitar: [0.5, 0, 0, 0.4, 0.12, 0.05],
  supersaw: [0.52, 0.05, 0, 0.55, 0.35, 0.25],
  upright: [0.5, 0, 0, 0.45, 0.1, 0],
  fingerbass: [0.5, 0, 0, 0.42, 0.04, 0],
  slapbass: [0.52, 0, 0, 0.42, 0.05, 0],
  sub808: [0.45, 0, 0, 0.5, 0.02, 0],
  flute: [0.5, 0, 0, 0.5, 0.32, 0.12],
  panflute: [0.5, 0, 0, 0.55, 0.4, 0.18],
  sax: [0.5, 0, 0, 0.5, 0.28, 0.08],
  clarinet: [0.5, 0, 0, 0.5, 0.28, 0.06],
  trumpet: [0.5, 0, 0, 0.5, 0.25, 0.08],
  choiraah: [0.5, 0, 0.05, 0.6, 0.5, 0.1],
  choirooh: [0.48, 0, 0.05, 0.6, 0.5, 0.1],
  voxpad: [0.48, 0, 0.1, 0.65, 0.55, 0.2],
  chorusepiano: [0.48, 0, 0, 0.5, 0.25, 0.12],
  chorusguitar: [0.5, 0, 0, 0.5, 0.28, 0.18],
  chorusstrings: [0.5, 0, 0.05, 0.6, 0.45, 0.08],
  laser: [0.5, 0.1, 0, 0.5, 0.3, 0.35],
  riser: [0.5, 0.1, 0, 0.55, 0.45, 0.25],
  divebomb: [0.5, 0.05, 0, 0.5, 0.35, 0.3],
  scifi: [0.55, 0.15, 0, 0.5, 0.3, 0.4],
  wind: [0.5, 0, 0, 0.6, 0.5, 0.1],
  tremoloep: [0.48, 0, 0, 0.5, 0.25, 0.08],
  rockorgan: [0.5, 0, 0, 0.45, 0.15, 0],
  lofikeys: [0.45, 0, 0, 0.5, 0.25, 0.1],
  harpsichord: [0.5, 0, 0, 0.5, 0.3, 0.05],
  wahguitar: [0.5, 0, 0, 0.45, 0.15, 0.1],
  fatbass: [0.5, 0.1, 0, 0.4, 0.02, 0],
  reesebass: [0.48, 0, 0, 0.45, 0.05, 0],
  polysynth: [0.5, 0.05, 0, 0.5, 0.3, 0.22],
  wahsynth: [0.5, 0, 0, 0.45, 0.2, 0.25],
  chiplead: [0.5, 0, 0, 0.4, 0.12, 0.2],
  phaserpad: [0.48, 0, 0.1, 0.6, 0.45, 0.15],
  sweeppad: [0.5, 0, 0, 0.65, 0.5, 0.2],
  glasspad: [0.52, 0, 0.05, 0.65, 0.5, 0.2],
  marimba: [0.5, 0, 0, 0.5, 0.28, 0.08],
  glockenspiel: [0.5, 0, 0, 0.55, 0.35, 0.18],
  kalimba: [0.5, 0, 0, 0.5, 0.3, 0.15],
  harp: [0.5, 0, 0, 0.55, 0.38, 0.08],
  pizzicato: [0.5, 0, 0, 0.45, 0.3, 0.05],
  frenchhorn: [0.5, 0, 0, 0.5, 0.35, 0.05],
}

/**
 * A VST3 plugin shapes its own sound: Tone, Resonance, Attack and Release do not reach it, so they rest at neutral,
 * with a little room reverb like the app's own sounds.
 */
const PLUGIN_SETTINGS: SoundSettings = [0.5, 0, 0, 0.5, 0.2, 0]

/** The player's own recordings sound as recorded: tone wide open, no added attack, a little room. */
const USER_SETTINGS: SoundSettings = [0.5, 0, 0, 0.5, 0.2, 0]

/** The recommended knob settings of an instrument; an unknown id gets the first instrument's, as `instrumentById` does. */
export const recommendedKnobs = (id: string): SoundSettings =>
  [...(isPluginSound(id) ? PLUGIN_SETTINGS : (SOUND_SETTINGS[instrumentById(id).id] ?? USER_SETTINGS))] as SoundSettings

/** The name to show for a track's sound: the plugin's own name, `missing` for a plugin that is not installed. */
export function soundName(sound: string, plugins: readonly PluginInfo[], missing = 'VST3'): string {
  if (!isPluginSound(sound)) return instrumentById(sound).name
  return pluginOf(sound, plugins)?.name ?? missing
}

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
  /** A recorded hit (bank `drum:<name>` in src/audio/sampleBanks.ts) played instead of the synthesis above once it loads. */
  sample?: string
}

export const PAD_NAMES = [
  'Kick', 'Snare', 'Closed Hat', 'Open Hat', 'Clap', 'Low Tom', 'Rim', 'Shaker',
  'Kick 2', 'Snare 2', 'Ride', 'Crash', 'High Tom', 'Cowbell', 'Conga', 'Perc',
] as const

/** What each pad plays in the shared layout above; it decides the pad's colour. */
const LAYOUT_KINDS: PadKind[] = [
  'kick', 'snare', 'hat', 'cymbal', 'clap', 'tom', 'snare', 'perc',
  'kick', 'snare', 'cymbal', 'cymbal', 'tom', 'bell', 'perc', 'perc',
]

export interface KitSpec {
  id: string
  name: string
  pads: DrumSpec[]
  /** Only for kits whose pads depart from the shared layout: what each pad plays, and what it is called. */
  kinds?: PadKind[]
  names?: string[]
  /** Recommended reverb for the kit, 0-1. */
  reverb: number
  /** Kit-wide effects on the synthesized pads (not on the player's own audio files). */
  drive?: number
  /** Bits, 2-8. */
  crush?: number
  /** A low-pass in Hz that dulls the whole kit, like an old sampler or a tape. */
  lowpass?: number
}

export const KITS: KitSpec[] = [
  {
    id: '808', name: 'Boom 808', reverb: 0.15,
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
    id: 'room', name: 'Room Kit', reverb: 0.3,
    pads: [
      { tone: [120, 52, 0.28, 1], noise: ['lowpass', 900, 0.7, 0.03, 0.4] },
      { tone: [190, 150, 0.14, 0.45, 'triangle'], noise: ['bandpass', 2600, 0.6, 0.24, 0.65], sample: 'snare' },
      { noise: ['highpass', 6500, 1, 0.06, 0.28], sample: 'hatclosed' },
      { noise: ['highpass', 6000, 1, 0.45, 0.24], sample: 'hatopen' },
      { noise: ['bandpass', 1100, 1, 0.24, 0.6], bursts: 4, sample: 'clap' },
      { tone: [105, 78, 0.5, 0.85], noise: ['lowpass', 600, 0.7, 0.05, 0.2], sample: 'tomlow' },
      { tone: [820, 780, 0.05, 0.4, 'triangle'], noise: ['bandpass', 1900, 4, 0.04, 0.35], sample: 'rim' },
      { noise: ['bandpass', 6500, 2, 0.12, 0.2], sample: 'shaker' },
      { tone: [95, 48, 0.4, 1], noise: ['lowpass', 500, 0.7, 0.04, 0.5] },
      { tone: [210, 170, 0.1, 0.4, 'triangle'], noise: ['bandpass', 3200, 0.8, 0.3, 0.6], sample: 'snare2' },
      { noise: ['bandpass', 7500, 2, 0.8, 0.2], tone: [4100, 4100, 0.6, 0.03, 'square'], sample: 'ride' },
      { noise: ['highpass', 4000, 0.5, 1.6, 0.32], sample: 'crash' },
      { tone: [190, 140, 0.4, 0.8], noise: ['lowpass', 900, 0.7, 0.05, 0.2], sample: 'tomhigh' },
      { tone: [560, 560, 0.3, 0.28, 'square'], noise: ['bandpass', 560, 8, 0.2, 0.2], sample: 'cowbell' },
      { tone: [260, 215, 0.28, 0.7], sample: 'conga' },
      { noise: ['bandpass', 3500, 6, 0.06, 0.5], sample: 'tambourine' },
    ],
  },
  {
    id: 'lofi', name: 'Dusty Lo-Fi', reverb: 0.2,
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
    id: 'latin', name: 'Latin Percussion', reverb: 0.25,
    kinds: ['kick', 'snare', 'perc', 'perc', 'clap', 'perc', 'bell', 'perc', 'kick', 'perc', 'bell', 'cymbal', 'perc', 'bell', 'perc', 'perc'],
    names: [
      'Kick', 'Snare', 'Shaker', 'Cabasa', 'Clap', 'Low Conga', 'Clave', 'Maracas',
      'Surdo', 'Timbale', 'Agogo', 'Crash', 'High Conga', 'Cowbell', 'Conga', 'Bongo',
    ],
    pads: [
      { tone: [140, 50, 0.3, 1] },
      { tone: [240, 200, 0.08, 0.4, 'triangle'], noise: ['highpass', 2400, 0.7, 0.12, 0.5], sample: 'snare2' },
      { noise: ['highpass', 9000, 1, 0.04, 0.26], sample: 'shaker' },
      { noise: ['bandpass', 6200, 3, 0.2, 0.22], sample: 'cabasa' },
      { noise: ['bandpass', 1700, 2, 0.1, 0.6], bursts: 2, sample: 'clap' },
      { tone: [180, 150, 0.32, 0.8], sample: 'congalow' },
      { tone: [2300, 2300, 0.04, 0.35, 'triangle'], sample: 'clave' },
      { noise: ['bandpass', 7200, 3, 0.07, 0.22], sample: 'maracas' },
      { tone: [98, 60, 0.5, 0.9] },
      { tone: [410, 330, 0.12, 0.6, 'triangle'] },
      { tone: [1050, 1050, 0.5, 0.14, 'square'], sample: 'agogo' },
      { noise: ['highpass', 6000, 0.6, 0.7, 0.24], sample: 'crash' },
      { tone: [300, 250, 0.22, 0.75], sample: 'congahigh' },
      { tone: [620, 620, 0.2, 0.3, 'square'], sample: 'cowbell' },
      { tone: [235, 195, 0.25, 0.75], sample: 'conga' },
      { tone: [350, 300, 0.18, 0.7], sample: 'bongo' },
    ],
  },
  {
    id: 'rock', name: 'Rock Kit', reverb: 0.25,
    pads: [
      { tone: [165, 46, 0.3, 1], noise: ['lowpass', 2600, 0.7, 0.025, 0.55] },
      { tone: [215, 165, 0.17, 0.6, 'triangle'], noise: ['bandpass', 2900, 0.55, 0.3, 0.85], sample: 'snare' },
      { metal: [340, 7200, 0.055, 0.34], sample: 'hatclosed' },
      { metal: [340, 6400, 0.45, 0.3], sample: 'hatopen' },
      { noise: ['bandpass', 1200, 1, 0.24, 0.6], bursts: 4, sample: 'clap' },
      { tone: [118, 72, 0.55, 0.95], noise: ['lowpass', 700, 0.7, 0.04, 0.25], sample: 'tomlow' },
      { tone: [880, 820, 0.05, 0.4, 'triangle'], noise: ['bandpass', 2100, 4, 0.04, 0.35], sample: 'rim' },
      { noise: ['bandpass', 6500, 2, 0.12, 0.2], sample: 'shaker' },
      { tone: [140, 42, 0.42, 1], noise: ['lowpass', 1800, 0.7, 0.03, 0.5] },
      { tone: [240, 190, 0.11, 0.5, 'triangle'], noise: ['bandpass', 3600, 0.8, 0.22, 0.75], sample: 'snare2' },
      { metal: [430, 5600, 1.2, 0.2], tone: [3100, 3100, 0.35, 0.05, 'triangle'], sample: 'ride' },
      { metal: [290, 3800, 2.0, 0.36], noise: ['highpass', 4500, 0.5, 1.4, 0.2], sample: 'crash' },
      { tone: [205, 140, 0.42, 0.9], noise: ['lowpass', 1000, 0.7, 0.04, 0.22], sample: 'tomhigh' },
      { tone: [560, 560, 0.3, 0.28, 'square'], noise: ['bandpass', 560, 8, 0.2, 0.2], sample: 'cowbell' },
      { tone: [160, 105, 0.48, 0.9], sample: 'conga' },
      { metal: [520, 6800, 0.3, 0.24], sample: 'tambourine' },
    ],
  },
  {
    id: 'jazz', name: 'Jazz Kit', reverb: 0.3,
    pads: [
      { tone: [98, 58, 0.24, 0.62], noise: ['lowpass', 500, 0.7, 0.03, 0.2] },
      { tone: [185, 165, 0.07, 0.16, 'triangle'], noise: ['bandpass', 3300, 0.5, 0.2, 0.36], sample: 'snare' },
      { metal: [360, 8200, 0.04, 0.2], sample: 'hatclosed' },
      { metal: [360, 7000, 0.3, 0.2], sample: 'hatopen' },
      { noise: ['bandpass', 2600, 0.6, 0.36, 0.22], sample: 'clap' },
      { tone: [122, 92, 0.42, 0.7], sample: 'tomlow' },
      { tone: [1750, 1750, 0.035, 0.3, 'triangle'], noise: ['bandpass', 2300, 5, 0.03, 0.24], sample: 'rim' },
      { noise: ['bandpass', 7000, 2.5, 0.08, 0.16], sample: 'shaker' },
      { tone: [84, 50, 0.3, 0.7] },
      { noise: ['bandpass', 3000, 0.6, 0.1, 0.24], sample: 'snare2' },
      { metal: [430, 6200, 1.5, 0.18], tone: [2900, 2900, 0.25, 0.03, 'triangle'], sample: 'ride' },
      { metal: [310, 4200, 2.2, 0.28], sample: 'crash' },
      { tone: [190, 150, 0.36, 0.7], sample: 'tomhigh' },
      { tone: [2900, 2900, 0.55, 0.14, 'triangle'], metal: [470, 7000, 0.7, 0.08], sample: 'cowbell' },
      { tone: [240, 205, 0.26, 0.6], sample: 'conga' },
      { metal: [520, 7600, 0.22, 0.16], sample: 'tambourine' },
    ],
  },
  {
    id: 'electro', name: 'Electro Kit', reverb: 0.15,
    pads: [
      { tone: [190, 48, 0.45, 1], noise: ['lowpass', 3000, 0.7, 0.01, 0.4] },
      { tone: [240, 180, 0.09, 0.4, 'triangle'], noise: ['bandpass', 3600, 0.6, 0.18, 0.7] },
      { metal: [380, 8400, 0.035, 0.3] },
      { metal: [380, 7400, 0.28, 0.26] },
      { noise: ['bandpass', 1800, 1.8, 0.14, 0.65], bursts: 4 },
      { tone: [300, 90, 0.35, 0.8, 'triangle'] },
      { tone: [2000, 2000, 0.02, 0.3, 'square'], noise: ['highpass', 3000, 1, 0.02, 0.3] },
      { noise: ['highpass', 7000, 1, 0.05, 0.2] },
      { tone: [140, 40, 0.8, 1], noise: ['lowpass', 1800, 0.7, 0.015, 0.4] },
      { noise: ['highpass', 1800, 0.7, 0.22, 0.75] },
      { metal: [460, 6600, 0.7, 0.18] },
      { metal: [320, 4600, 1.6, 0.3], noise: ['highpass', 5500, 0.5, 1.2, 0.16] },
      { tone: [480, 140, 0.3, 0.75, 'triangle'] },
      { tone: [1600, 1600, 0.12, 0.25, 'square'], noise: ['bandpass', 1600, 10, 0.1, 0.2] },
      { tone: [700, 300, 0.15, 0.55] },
      { tone: [3000, 800, 0.05, 0.35, 'square'] },
    ],
  },
  {
    id: 'trap', name: 'Trap Kit', reverb: 0.1,
    pads: [
      { tone: [150, 34, 1.3, 1] },
      { tone: [260, 200, 0.07, 0.3, 'triangle'], noise: ['highpass', 2600, 0.7, 0.16, 0.6] },
      { metal: [400, 9000, 0.03, 0.3] },
      { metal: [400, 8000, 0.22, 0.24] },
      { noise: ['bandpass', 1600, 1.2, 0.22, 0.7], bursts: 3 },
      { tone: [90, 40, 1.8, 1] },
      { tone: [1900, 1900, 0.025, 0.32, 'square'], noise: ['bandpass', 2600, 6, 0.025, 0.3] },
      { metal: [400, 9500, 0.015, 0.22] },
      { tone: [120, 32, 2.2, 1] },
      { noise: ['bandpass', 2200, 0.8, 0.12, 0.75], bursts: 2 },
      { metal: [520, 7000, 0.5, 0.16] },
      { metal: [300, 4000, 2.2, 0.3], noise: ['highpass', 4800, 0.5, 1.6, 0.18] },
      { tone: [240, 120, 0.45, 0.8] },
      { tone: [900, 900, 0.3, 0.22, 'triangle'] },
      { tone: [600, 600, 0.6, 0.18], metal: [600, 6000, 0.3, 0.05] },
      { tone: [2400, 2400, 0.2, 0.15] },
    ],
  },
  {
    id: 'fx', name: 'FX Kit', reverb: 0.4,
    kinds: ['kick', 'fx', 'fx', 'fx', 'fx', 'fx', 'fx', 'fx', 'kick', 'clap', 'cymbal', 'cymbal', 'fx', 'bell', 'fx', 'fx'],
    names: [
      'Sub Boom', 'Impact', 'Zap', 'Riser', 'Noise Sweep', 'Laser Drop', 'Blip Up', 'Whistle',
      'Sub Drop', 'Stutter', 'Gong', 'Wash', 'Sweep Up', 'Bell', 'Glitch', 'Tick',
    ],
    pads: [
      { tone: [90, 28, 1.6, 1], noise: ['lowpass', 400, 0.7, 1.2, 0.5] },
      { noise: ['bandpass', 2400, 1, 0.6, 0.6], tone: [300, 60, 0.5, 0.5, 'sawtooth'] },
      { tone: [4000, 200, 0.25, 0.3, 'square'] },
      { tone: [200, 3200, 0.9, 0.25, 'sawtooth'] },
      { noise: ['highpass', 1200, 0.7, 1.4, 0.5] },
      { tone: [1800, 60, 0.6, 0.4, 'sawtooth'] },
      { tone: [1200, 2400, 0.12, 0.3, 'square'] },
      { noise: ['bandpass', 9000, 8, 0.4, 0.3] },
      { tone: [60, 22, 2.5, 1], metal: [180, 1800, 1.2, 0.2] },
      { noise: ['bandpass', 500, 2, 0.9, 0.8], bursts: 6 },
      { metal: [700, 3000, 2.4, 0.22] },
      { metal: [150, 2500, 3, 0.35], noise: ['highpass', 3000, 0.5, 2.5, 0.25] },
      { tone: [880, 1760, 0.4, 0.3, 'triangle'] },
      { tone: [2600, 2550, 0.8, 0.18], metal: [1300, 9000, 0.6, 0.05] },
      { tone: [440, 110, 0.35, 0.5, 'square'] },
      { tone: [6000, 6000, 0.03, 0.25, 'square'], noise: ['highpass', 8000, 1, 0.03, 0.3] },
    ],
  },
  {
    id: 'house', name: 'House Kit', reverb: 0.18,
    pads: [
      { tone: [150, 45, 0.45, 1], noise: ['lowpass', 3000, 0.7, 0.01, 0.3] },
      { tone: [210, 180, 0.1, 0.35, 'triangle'], noise: ['highpass', 2000, 0.7, 0.18, 0.6] },
      { metal: [350, 8600, 0.04, 0.3] },
      { metal: [350, 7600, 0.32, 0.28] },
      { noise: ['bandpass', 1300, 1.3, 0.25, 0.7], bursts: 4 },
      { tone: [140, 90, 0.35, 0.8] },
      { tone: [1800, 1800, 0.025, 0.3, 'square'], noise: ['bandpass', 2500, 6, 0.025, 0.3] },
      { noise: ['highpass', 6500, 1, 0.08, 0.2] },
      { tone: [130, 40, 0.6, 1] },
      { tone: [250, 200, 0.08, 0.3, 'triangle'], noise: ['bandpass', 2200, 0.8, 0.15, 0.7] },
      { metal: [450, 6000, 1, 0.18] },
      { metal: [300, 4200, 1.6, 0.3], noise: ['highpass', 5000, 0.5, 1.2, 0.18] },
      { tone: [220, 150, 0.3, 0.8] },
      { tone: [560, 560, 0.25, 0.25, 'square'], noise: ['bandpass', 845, 8, 0.2, 0.15] },
      { tone: [250, 210, 0.22, 0.7] },
      { metal: [600, 7500, 0.1, 0.18] },
    ],
  },
  {
    id: 'crushed', name: 'Crushed Kit', reverb: 0.12, crush: 5, lowpass: 7000,
    pads: [
      { tone: [130, 48, 0.4, 1], noise: ['lowpass', 1500, 0.7, 0.02, 0.4] },
      { tone: [200, 170, 0.12, 0.4, 'triangle'], noise: ['bandpass', 1800, 0.7, 0.2, 0.75] },
      { metal: [320, 7000, 0.05, 0.3] },
      { metal: [320, 6200, 0.35, 0.26] },
      { noise: ['bandpass', 1200, 1.2, 0.22, 0.7], bursts: 3 },
      { tone: [120, 80, 0.4, 0.85] },
      { tone: [1500, 1500, 0.03, 0.3, 'square'], noise: ['bandpass', 2000, 5, 0.03, 0.3] },
      { noise: ['bandpass', 5000, 1.5, 0.1, 0.22] },
      { tone: [110, 42, 0.55, 1], noise: ['lowpass', 900, 0.7, 0.03, 0.35] },
      { noise: ['bandpass', 2400, 0.7, 0.16, 0.8] },
      { metal: [420, 5200, 0.9, 0.16] },
      { metal: [290, 3600, 1.4, 0.28] },
      { tone: [190, 130, 0.3, 0.8] },
      { tone: [700, 700, 0.18, 0.25, 'square'] },
      { tone: [230, 190, 0.2, 0.7] },
      { tone: [3000, 1200, 0.04, 0.3, 'square'] },
    ],
  },
  {
    id: 'industrial', name: 'Industrial Kit', reverb: 0.3, drive: 0.55, lowpass: 9000,
    pads: [
      { tone: [170, 40, 0.5, 1], noise: ['lowpass', 2000, 0.7, 0.03, 0.5] },
      { tone: [180, 140, 0.15, 0.5], noise: ['bandpass', 1500, 0.6, 0.25, 0.9] },
      { metal: [260, 6000, 0.05, 0.3] },
      { metal: [260, 5000, 0.5, 0.28] },
      { noise: ['bandpass', 900, 1.5, 0.3, 0.8], bursts: 5 },
      { tone: [100, 60, 0.5, 0.9], metal: [150, 1200, 0.3, 0.1] },
      { metal: [800, 3000, 0.06, 0.3] },
      { noise: ['bandpass', 4000, 3, 0.15, 0.3] },
      { tone: [90, 30, 0.9, 1], metal: [120, 900, 0.4, 0.12] },
      { noise: ['highpass', 1200, 0.7, 0.3, 0.8], metal: [500, 2500, 0.2, 0.1] },
      { metal: [210, 2600, 1.4, 0.25] },
      { metal: [170, 2200, 2.2, 0.35], noise: ['highpass', 3000, 0.5, 1.5, 0.2] },
      { tone: [160, 90, 0.4, 0.9], metal: [240, 1500, 0.25, 0.1] },
      { metal: [410, 2000, 0.6, 0.3] },
      { tone: [300, 120, 0.2, 0.6, 'sawtooth'] },
      { metal: [1200, 5000, 0.08, 0.25] },
    ],
  },
  {
    id: 'brush', name: 'Brush Kit', reverb: 0.32, lowpass: 12000,
    pads: [
      { tone: [90, 55, 0.25, 0.55], noise: ['lowpass', 400, 0.7, 0.03, 0.15] },
      { noise: ['bandpass', 3000, 0.4, 0.35, 0.3] },
      { noise: ['highpass', 7000, 0.7, 0.05, 0.14], metal: [380, 8000, 0.03, 0.1] },
      { metal: [380, 7000, 0.4, 0.14] },
      { noise: ['bandpass', 2500, 0.5, 0.6, 0.22] },
      { tone: [115, 90, 0.4, 0.55] },
      { tone: [1600, 1600, 0.03, 0.22, 'triangle'], noise: ['bandpass', 2200, 5, 0.03, 0.18] },
      { noise: ['bandpass', 6000, 1.5, 0.18, 0.16] },
      { tone: [75, 48, 0.3, 0.6] },
      { noise: ['bandpass', 2800, 0.5, 0.12, 0.3] },
      { metal: [440, 6400, 1.6, 0.14], tone: [3000, 3000, 0.3, 0.03, 'triangle'] },
      { metal: [320, 4400, 2.4, 0.22] },
      { tone: [175, 140, 0.35, 0.55] },
      { tone: [2800, 2800, 0.4, 0.1, 'triangle'] },
      { tone: [220, 190, 0.25, 0.5] },
      { noise: ['highpass', 8000, 0.7, 0.04, 0.12] },
    ],
  },
  {
    id: 'cinematic', name: 'Cinematic Kit', reverb: 0.55,
    kinds: ['kick', 'snare', 'hat', 'cymbal', 'clap', 'tom', 'perc', 'perc', 'kick', 'snare', 'cymbal', 'cymbal', 'tom', 'bell', 'tom', 'perc'],
    names: [
      'Boom', 'Hit', 'Tick', 'Shimmer', 'Stomp', 'Low Taiko', 'Rim', 'Shaker',
      'Sub Boom', 'Snap', 'Ride', 'Crash Swell', 'High Taiko', 'Anvil', 'Frame Drum', 'Click',
    ],
    pads: [
      { tone: [110, 32, 1.4, 1], noise: ['lowpass', 600, 0.7, 0.5, 0.4] },
      { tone: [160, 90, 0.4, 0.7], noise: ['bandpass', 1200, 0.6, 0.6, 0.9] },
      { metal: [500, 9000, 0.04, 0.22] },
      { metal: [700, 5000, 2.5, 0.16] },
      { noise: ['lowpass', 1200, 0.7, 0.4, 0.9], tone: [80, 40, 0.5, 0.6] },
      { tone: [85, 55, 1, 1], noise: ['lowpass', 500, 0.7, 0.1, 0.3] },
      { tone: [1200, 1200, 0.04, 0.3, 'triangle'] },
      { noise: ['bandpass', 5000, 1.2, 0.25, 0.2] },
      { tone: [60, 22, 2.5, 1] },
      { noise: ['highpass', 2500, 0.7, 0.2, 0.8] },
      { metal: [400, 5500, 2, 0.16] },
      { metal: [220, 3000, 3.5, 0.32], noise: ['highpass', 2500, 0.5, 3, 0.2] },
      { tone: [140, 95, 0.8, 0.95], noise: ['lowpass', 800, 0.7, 0.08, 0.25] },
      { metal: [900, 2400, 1.5, 0.25], tone: [1800, 1790, 1.2, 0.1] },
      { tone: [180, 140, 0.6, 0.8], noise: ['bandpass', 600, 1, 0.2, 0.2] },
      { tone: [4000, 4000, 0.02, 0.25, 'square'] },
    ],
  },
  {
    id: 'chip', name: '8-Bit Kit', reverb: 0.08, crush: 3,
    pads: [
      { tone: [200, 40, 0.25, 1, 'triangle'] },
      { noise: ['lowpass', 5000, 0.7, 0.15, 0.7], tone: [300, 150, 0.06, 0.4, 'square'] },
      { noise: ['highpass', 8000, 0.7, 0.03, 0.3] },
      { noise: ['highpass', 7000, 0.7, 0.25, 0.25] },
      { noise: ['bandpass', 2000, 1, 0.12, 0.7], bursts: 2 },
      { tone: [220, 110, 0.2, 0.7, 'triangle'] },
      { tone: [1500, 1500, 0.03, 0.3, 'square'] },
      { noise: ['highpass', 9000, 0.7, 0.05, 0.25] },
      { tone: [150, 30, 0.4, 1, 'square'] },
      { noise: ['bandpass', 3000, 0.7, 0.1, 0.7] },
      { noise: ['highpass', 5000, 0.7, 0.6, 0.18] },
      { noise: ['highpass', 3000, 0.7, 1, 0.3] },
      { tone: [440, 220, 0.2, 0.6, 'triangle'] },
      { tone: [880, 1760, 0.1, 0.25, 'square'] },
      { tone: [660, 330, 0.12, 0.4, 'square'] },
      { tone: [1320, 2640, 0.08, 0.2, 'square'] },
    ],
  },
  {
    id: 'glitch', name: 'Glitch Kit', reverb: 0.2, crush: 6, drive: 0.2,
    kinds: ['kick', 'snare', 'hat', 'fx', 'clap', 'fx', 'perc', 'hat', 'kick', 'fx', 'fx', 'cymbal', 'fx', 'bell', 'fx', 'perc'],
    names: [
      'Kick', 'Snap', 'Tick', 'Bit Sweep', 'Stutter', 'Drop', 'Click', 'Fizz',
      'Sub', 'Buzz', 'Warp', 'Noise Hit', 'Rise', 'Ping', 'Chirp', 'Pop',
    ],
    pads: [
      { tone: [180, 45, 0.3, 1] },
      { noise: ['highpass', 2500, 0.7, 0.08, 0.8] },
      { tone: [8000, 8000, 0.01, 0.25, 'square'] },
      { tone: [3000, 100, 0.4, 0.3, 'sawtooth'] },
      { noise: ['bandpass', 1500, 2, 0.4, 0.8], bursts: 8 },
      { tone: [900, 40, 0.35, 0.6, 'square'] },
      { tone: [2500, 2500, 0.008, 0.35, 'square'] },
      { noise: ['bandpass', 9000, 4, 0.06, 0.3] },
      { tone: [70, 30, 0.9, 1] },
      { tone: [110, 110, 0.25, 0.3, 'sawtooth'] },
      { tone: [400, 1600, 0.3, 0.3, 'square'] },
      { noise: ['lowpass', 3000, 0.7, 0.4, 0.6] },
      { tone: [200, 2000, 0.5, 0.25, 'sawtooth'] },
      { tone: [1760, 1760, 0.3, 0.2] },
      { tone: [2400, 4800, 0.05, 0.25, 'triangle'] },
      { tone: [600, 200, 0.03, 0.5] },
    ],
  },
]

/**
 * What the pads show for a drum plugin: the General MIDI drum map for notes 36 to 51, which most drum plugins
 * follow. It has no synth pads and no reverb of its own; the plugin makes the sound.
 */
const PLUGIN_KIT: KitSpec = {
  id: 'vst3',
  name: 'VST3',
  pads: [],
  reverb: 0,
  names: [
    'Kick', 'Side Stick', 'Snare', 'Clap', 'Snare 2', 'Low Floor Tom', 'Closed Hat', 'High Floor Tom',
    'Pedal Hat', 'Low Tom', 'Open Hat', 'Low-Mid Tom', 'Hi-Mid Tom', 'Crash', 'High Tom', 'Ride',
  ],
  kinds: ['kick', 'perc', 'snare', 'clap', 'snare', 'tom', 'hat', 'tom', 'hat', 'tom', 'cymbal', 'tom', 'tom', 'cymbal', 'tom', 'cymbal'],
}

/** A kit from the player's sound folder: one audio file per pad, named after the file; pads without one stay silent. */
function userKit(id: string): KitSpec | undefined {
  const info = userSoundInfo(id)
  if (info?.kind !== 'kit' || !info.pads) return undefined
  const files = info.pads
  return {
    id,
    name: info.name,
    reverb: 0.1,
    pads: Array.from({ length: 16 }, (_, pad) => (pad < files.length ? { sample: userPadHit(id, pad) } : {})),
    names: Array.from({ length: 16 }, (_, pad) => (pad < files.length ? files[pad].replace(/\.[^.]+$/, '') : `Pad ${pad + 1}`)),
  }
}

export const kitById = (id: string): KitSpec =>
  isPluginSound(id) ? PLUGIN_KIT : ((isUserSound(id) ? userKit(id) : KITS.find((k) => k.id === id)) ?? KITS[0])

export const padKinds = (kit: KitSpec): PadKind[] => kit.kinds ?? LAYOUT_KINDS
export const padNames = (kit: KitSpec): readonly string[] => kit.names ?? PAD_NAMES

/** What a pad is called: the player's own audio file when one is loaded, otherwise the kit's name for it. */
export const padNameOf = (kitId: string, pad: number, sampleNames: Record<number, string>): string =>
  sampleNames[pad] ?? padNames(kitById(kitId))[pad] ?? `Pad ${pad + 1}`

/** The colour of each of the 16 pads for a kit, with the pads that play the player's own audio files marked apart. */
export function padColorsOf(kitId: string, sampleNames: Record<number, string>): number[] {
  return padKinds(kitById(kitId)).map((kind, pad) => (pad in sampleNames ? PAD_KIND_COLORS.sample : PAD_KIND_COLORS[kind]))
}
