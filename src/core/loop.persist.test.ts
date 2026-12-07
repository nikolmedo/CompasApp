import { describe, expect, it } from 'vitest'
import { newGroove, setPartLength, setStepNotes, stepsOf, toggleHit } from './groove'
import { GRIDS, MAX_BARS, validateLoop, validateSong, type GridId, type Track } from './loop'
import { SCALE_IDS } from './theory'

/** A loop as the app keeps it: drums first, three layers, some with their own knobs, one muted. */
const tracks = (): Track[] => [
  { id: 'drums', kind: 'drums', sound: '808', volume: 0.9, muted: false, notes: [{ start: 0, duration: 0.25, note: 0, velocity: 0.8 }, { start: 1, duration: 0.25, note: 1, velocity: 1 }] },
  { id: 'keys1', kind: 'keys', sound: 'epiano', volume: 0.8, muted: false, notes: [{ start: 0.5, duration: 1.5, note: 60, velocity: 0.62 }], knobs: [0.5, 0.1, 0, 0.45, 0.25, 0.1, 0.8] },
  { id: 'keys2', kind: 'keys', sound: 'subbass', volume: 0.8, muted: true, notes: [{ start: 2, duration: 2, note: 36, velocity: 0.9 }], knobs: [0.3, 0, 0, 0.3, 0, 0, 0.75] },
  { id: 'keys3', kind: 'keys', sound: 'pluck', volume: 0.7, muted: false, notes: [] },
]

/** Through JSON, as both a song file and the saved session are. */
const roundTrip = <T>(value: T): T => JSON.parse(JSON.stringify(value))

describe('validateSong keeps what it already did for valid files', () => {
  it('returns a representative song file unchanged, with the first layer armed when none fits', () => {
    const song = { format: 'compas-song', version: 1, bpm: 104, bars: 4, tracks: tracks(), armed: 'keys2', key: 7, scale: 'Dor', knobs: [0.5, 0, 0, 0.5, 0.2, 0, 0.8, 0.8], quantize: '1/8' }
    expect(validateSong(roundTrip(song))).toEqual({ bpm: 104, bars: 4, tracks: tracks(), armed: 'keys2', key: 7, scale: 'Dor', knobs: [0.5, 0, 0, 0.5, 0.2, 0, 0.8, 0.8], quantize: '1/8' })
    expect(validateSong(roundTrip({ ...song, armed: 'drums' }))?.armed).toBe('keys1')
  })

  it('still brings out-of-range values back in and rejects a malformed track set', () => {
    const song = { format: 'compas-song', bpm: 999, bars: 99, key: -1, tracks: [{ ...tracks()[0], volume: 7 }, { ...tracks()[1], notes: [{ start: 9, duration: 100, note: 200, velocity: 3 }, { start: 'x' }] }] }
    const valid = validateSong(song)!
    expect(valid.bpm).toBe(240)
    expect(valid.bars).toBeUndefined()
    expect(valid.key).toBe(11)
    expect(valid.tracks[0].volume).toBe(1)
    expect(valid.tracks[1].notes).toEqual([{ start: 1, duration: 64, note: 127, velocity: 1 }])
    expect(validateSong({ format: 'compas-song', tracks: [tracks()[0], { id: 'keys1', kind: 'keys' }] })).toBeNull()
  })
})

describe('validateSong rejects prototype keys as scale or grid', () => {
  it('drops a scale or quantize that only exists on Object.prototype', () => {
    for (const name of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      const valid = validateSong({ format: 'compas-song', tracks: tracks(), scale: name, quantize: name })!
      expect(valid.tracks).toHaveLength(4)
      expect(valid.scale).toBeUndefined()
      expect(valid.quantize).toBeUndefined()
    }
  })
})

describe('validateLoop: the saved loop, field by field', () => {
  it('returns a loop saved by the app value for value, for every length, scale and grid', () => {
    const grids = Object.keys(GRIDS) as GridId[]
    expect(grids).toHaveLength(7)
    expect(SCALE_IDS).toHaveLength(31)
    for (let bars = 1; bars <= MAX_BARS; bars++) {
      for (const scale of SCALE_IDS) {
        for (const quantize of grids) {
          const loop = { bpm: 96, bars, tracks: tracks(), armed: 'keys3', key: 11, scale, knobs: [0.5, 0, 0, 0.5, 0.2, 0, 0.8, 0.8], quantize }
          expect(validateLoop(roundTrip(loop))).toEqual(loop)
        }
      }
    }
  })

  // The app records these itself: a short-gate 1/32 arpeggio, a key hit at MIDI velocity 1, a start off the grid.
  it('keeps very short, very soft and off-grid notes exactly as recorded', () => {
    const recorded = { ...tracks()[1], notes: [{ start: 0.1, duration: 0.03, note: 60, velocity: 1 / 127 }, { start: 7.3, duration: 0.004166666666666667, note: 64, velocity: 0.7 }] }
    const loop = { bars: 2, tracks: [tracks()[0], recorded], armed: 'keys1' }
    expect(validateLoop(roundTrip(loop))).toEqual(loop)
  })

  // setBars keeps a note's length when the loop gets shorter, so a saved note can outlast its loop.
  it('keeps a note longer than the loop, as shortening the loop leaves it', () => {
    const held = { ...tracks()[1], notes: [{ start: 0, duration: 8, note: 60, velocity: 0.6 }] }
    expect(validateLoop({ bars: 1, tracks: [tracks()[0], held] }).tracks?.[1].notes).toEqual([{ start: 0, duration: 8, note: 60, velocity: 0.6 }])
  })

  it('still wraps a start outside the loop and repairs a length or velocity that is not above zero', () => {
    const broken = { ...tracks()[1], notes: [{ start: 9, duration: 0, note: 60, velocity: -1 }, { start: -1, duration: -2, note: 62, velocity: 0 }, { start: 1, duration: 100, note: 64, velocity: 3 }] }
    expect(validateLoop({ bars: 2, tracks: [tracks()[0], broken] }).tracks?.[1].notes).toEqual([
      { start: 1, duration: 0.05, note: 60, velocity: 0.01 },
      { start: 7, duration: 0.05, note: 62, velocity: 0.01 },
      { start: 1, duration: 64, note: 64, velocity: 1 },
    ])
  })

  it('leaves out each field that does not fit and keeps the others', () => {
    const loop = validateLoop({ bpm: 'fast', bars: 0, tracks: tracks(), armed: 'nobody', key: '3', scale: 'Nope', knobs: [1, 2], quantize: 'constructor' })
    expect(loop).toEqual({ tracks: tracks(), armed: 'keys1' })
  })

  it('leaves out the whole track set when it is not a loop, and with it the armed layer', () => {
    for (const bad of ['oops', [], null, [tracks()[0]], [...tracks(), { id: 'x', kind: 'guitar', sound: '', notes: [] }], [{ ...tracks()[1], notes: 'none' }]]) {
      const loop = validateLoop({ bpm: 120, tracks: bad, armed: 'keys1' })
      expect(loop).toEqual({ bpm: 120 })
    }
  })
})

describe('validateLoop with fallback tracks: the saved session, track by track', () => {
  const fallback = (): Track[] => tracks().map((track) => ({ ...track, sound: `default-${track.id}`, notes: [] }))

  it('replaces only the track that does not fit, by the fallback at its place, and keeps the others value for value', () => {
    const saved = roundTrip(tracks()) as unknown[]
    saved[2] = { id: 'keys2', kind: 'keys' }
    const loop = validateLoop({ bars: 2, tracks: saved, armed: 'keys2' }, fallback())
    expect(loop.tracks).toEqual([tracks()[0], tracks()[1], fallback()[2], tracks()[3]])
    expect(loop.armed).toBe('keys2')
  })

  it('does not pad a shorter set, and drops a broken track with no fallback or whose fallback id is already taken', () => {
    expect(validateLoop({ tracks: [tracks()[0], tracks()[2]] }, fallback()).tracks).toEqual([tracks()[0], tracks()[2]])
    const extra = validateLoop({ tracks: [...tracks(), { id: 'keys4' }] }, fallback())
    expect(extra.tracks).toEqual(tracks())
    // The fallback at index 1 is keys1, which the track at index 2 already is.
    const taken = validateLoop({ tracks: [tracks()[0], { kind: 'nope' }, tracks()[1]] }, fallback())
    expect(taken.tracks).toEqual([tracks()[0], tracks()[1]])
  })

  it('still leaves out a set that is not a list or has no drums and keys after the replacement', () => {
    for (const bad of ['oops', null, [], [tracks()[0]]]) expect(validateLoop({ bpm: 120, tracks: bad }, fallback())).toEqual({ bpm: 120 })
  })

  it('does not change what song files get: one malformed track among four still rejects the file', () => {
    const saved = roundTrip(tracks()) as unknown[]
    saved[2] = { id: 'keys2', kind: 'keys' }
    expect(validateSong({ format: 'compas-song', tracks: saved })).toBeNull()
    expect(validateLoop({ tracks: saved })).not.toHaveProperty('tracks')
  })
})

describe('song files carry the Groove pattern', () => {
  const pattern = () => setStepNotes(toggleHit(newGroove(['epiano', 'subbass', 'pluck']), 0, 4), 4, 2, [60, 64])

  it('validates the pattern a file holds', () => {
    const valid = validateSong(roundTrip({ format: 'compas-song', tracks: tracks(), groove: setPartLength(pattern(), 32) }))!
    expect(valid.groove).toEqual(setPartLength(pattern(), 32))
  })

  it('opens a file saved before parts existed with its pattern as part A', () => {
    const steps = Array.from({ length: 32 }, (_, i) => (i === 4 ? { notes: [], velocity: 0.8, gate: 1 } : null))
    const old = { kit: '808', length: 32, tracks: [{ id: 'drum1', kind: 'drums', pad: 0, sound: '', muted: false, steps }] }
    const valid = validateSong(roundTrip({ format: 'compas-song', version: 1, tracks: tracks(), groove: old }))!
    expect(valid.groove!.parts.map((part) => [part.name, part.length])).toEqual([['A', 32]])
    expect(stepsOf(valid.groove!, 0)[4]).toEqual({ notes: [], velocity: 0.8, gate: 1 })
    // Files from before the kind was written open in the view they were saved from: unknown, so none is given.
    expect(valid).not.toHaveProperty('kind')
  })

  it('says which view a file belongs to', () => {
    expect(validateSong({ format: 'compas-song', version: 2, kind: 'groove', tracks: tracks() })!.kind).toBe('groove')
    expect(validateSong({ format: 'compas-song', version: 2, kind: 'loop', tracks: tracks() })!.kind).toBe('loop')
    expect(validateSong({ format: 'compas-song', version: 2, kind: 'piano', tracks: tracks() })).not.toHaveProperty('kind')
  })

  it('opens a file without a pattern, or with a broken one, with no pattern at all', () => {
    expect(validateSong({ format: 'compas-song', tracks: tracks() })).not.toHaveProperty('groove')
    const broken = validateSong({ format: 'compas-song', tracks: tracks(), groove: { kit: 7, tracks: [] } })!
    expect(broken.tracks).toEqual(tracks())
    expect(broken).not.toHaveProperty('groove')
  })
})

describe('MIDI out on layers and Groove tracks', () => {
  const song = (patch: (song: Record<string, any>) => void) => {
    const groove = roundTrip(newGroove(['epiano', 'subbass', 'pluck']))
    const value: Record<string, any> = { format: 'compas-song', version: 2, bpm: 110, bars: 2, tracks: tracks(), armed: 'keys1', groove }
    patch(value)
    return validateSong(roundTrip(value))!
  }

  it('loads a song saved before MIDI out unchanged: no layer or track gets one', () => {
    const valid = song(() => undefined)
    expect(valid.tracks).toEqual(tracks())
    expect(valid.tracks.every((track) => !('midiOut' in track))).toBe(true)
    expect(valid.groove!.tracks.every((track) => !('midiOut' in track))).toBe(true)
    expect(valid.groove).toEqual(roundTrip(newGroove(['epiano', 'subbass', 'pluck'])))
  })

  it('keeps a layer’s and a track’s MIDI out exactly, on pads and keys alike', () => {
    const keys = { port: 'MIDIOUT5 (MPK mini IV)', channel: 2, mode: 'external' }
    const pads = { port: 'loopMIDI Port', channel: 10, mode: 'both' }
    const valid = song((s) => {
      s.tracks[0].midiOut = pads
      s.tracks[1].midiOut = keys
      s.groove.tracks[0].midiOut = pads
      s.groove.tracks[4].midiOut = keys
    })
    expect(valid.tracks[0].midiOut).toEqual(pads)
    expect(valid.tracks[1].midiOut).toEqual(keys)
    expect(valid.groove!.tracks[0].midiOut).toEqual(pads)
    expect(valid.groove!.tracks[4].midiOut).toEqual(keys)
    // Saved again and read back, it is the same data, so the saved session is never seen as changed.
    expect(validateSong(roundTrip({ format: 'compas-song', ...valid }))).toEqual(valid)
  })

  it('drops a malformed MIDI out and keeps the layer and the track', () => {
    const valid = song((s) => {
      s.tracks[1].midiOut = { port: 'Synth', channel: 0, mode: 'both' }
      s.groove.tracks[4].midiOut = 'Synth'
    })
    expect(valid.tracks[1]).toEqual(tracks()[1])
    expect(valid.groove!.tracks[4]).toEqual(roundTrip(newGroove(['epiano', 'subbass', 'pluck'])).tracks[4])
  })

  it('checks the saved session the same way', () => {
    const saved = tracks()
    const loop = validateLoop(roundTrip({ tracks: [{ ...saved[0], midiOut: { port: 'Synth', channel: 1, mode: 'both' } }, { ...saved[1], midiOut: { channel: 3 } }, saved[2], saved[3]] }), tracks())
    expect(loop.tracks![0].midiOut).toEqual({ port: 'Synth', channel: 1, mode: 'both' })
    expect(loop.tracks![1]).toEqual(tracks()[1])
  })
})
