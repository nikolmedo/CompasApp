import { describe, expect, it } from 'vitest'
import { findOutPort, midiOutPorts, noteOffBytes, noteOnBytes, sameMidiOut, soundsInApp, trackFx, validMidiOut } from './midiOut'

describe('note bytes for an external MIDI output', () => {
  it('puts the channel (1-16) in the status byte', () => {
    expect(noteOnBytes(1, 60, 1)).toEqual([0x90, 60, 127])
    expect(noteOnBytes(10, 36, 0.5)).toEqual([0x99, 36, 64])
    expect(noteOnBytes(16, 72, 0.8)).toEqual([0x9f, 72, 102])
    expect(noteOffBytes(1, 60)).toEqual([0x80, 60, 0])
    expect(noteOffBytes(16, 72)).toEqual([0x8f, 72, 0])
  })

  it('never sends velocity 0, which would be a note off, nor above 127', () => {
    expect(noteOnBytes(1, 60, 0)).toEqual([0x90, 60, 1])
    expect(noteOnBytes(1, 60, 0.001)).toEqual([0x90, 60, 1])
    expect(noteOnBytes(1, 60, 2)).toEqual([0x90, 60, 127])
  })

  it('keeps the note inside 0-127', () => {
    expect(noteOnBytes(1, 130, 1)[1]).toBe(127)
    expect(noteOffBytes(1, -3)[1]).toBe(0)
  })
})

describe('a layer or track MIDI out setting', () => {
  it('keeps a well-formed one exactly as it is', () => {
    const out = { port: 'MIDIOUT5 (MPK mini IV)', channel: 3, mode: 'external' }
    expect(validMidiOut(out)).toEqual(out)
    expect(validMidiOut({ port: 'Synth', channel: 16, mode: 'both' })).toEqual({ port: 'Synth', channel: 16, mode: 'both' })
  })

  it('drops a malformed one: no port, a channel outside 1-16 or not whole, an unknown mode, not an object', () => {
    for (const bad of [
      undefined,
      null,
      'Synth',
      { channel: 1, mode: 'both' },
      { port: '', channel: 1, mode: 'both' },
      { port: 'Synth', channel: 0, mode: 'both' },
      { port: 'Synth', channel: 17, mode: 'both' },
      { port: 'Synth', channel: 2.5, mode: 'both' },
      { port: 'Synth', channel: '2', mode: 'both' },
      { port: 'Synth', channel: 2, mode: 'thru' },
      { port: 'Synth', channel: 2 },
      { port: 'x'.repeat(200), channel: 2, mode: 'both' },
    ]) expect(validMidiOut(bad)).toBeUndefined()
  })

  it('sounds in the app without a MIDI out, or with mode both; external sends only MIDI', () => {
    expect(soundsInApp(undefined)).toBe(true)
    expect(soundsInApp({ port: 'Synth', channel: 1, mode: 'both' })).toBe(true)
    expect(soundsInApp({ port: 'Synth', channel: 1, mode: 'external' })).toBe(false)
  })

  it('tells when two settings send to the same place', () => {
    const a = { port: 'Synth', channel: 1, mode: 'both' } as const
    expect(sameMidiOut(a, { ...a, mode: 'external' })).toBe(true)
    expect(sameMidiOut(a, { ...a, channel: 2 })).toBe(false)
    expect(sameMidiOut(a, { ...a, port: 'Other' })).toBe(false)
    expect(sameMidiOut(a, undefined)).toBe(false)
    expect(sameMidiOut(undefined, undefined)).toBe(true)
  })
})

describe('which outputs a layer can send to', () => {
  const ports = [
    { name: 'MPK mini IV' },
    { name: 'MIDIOUT2 (MPK mini IV)' },
    { name: 'MIDIOUT3 (MPK mini IV)' },
    { name: 'MIDIOUT4 (MPK mini IV)' },
    { name: 'MIDIOUT5 (MPK mini IV)' },
    { name: 'loopMIDI Port' },
  ]

  it('offers every output but the MPK control ports, which carry its screen and lights', () => {
    expect(midiOutPorts(ports).map((p) => p.name)).toEqual(['MPK mini IV', 'MIDIOUT5 (MPK mini IV)', 'loopMIDI Port'])
  })

  it('finds a port by its name, never a control port, and nothing for a port that is not connected', () => {
    expect(findOutPort(ports, 'MIDIOUT5 (MPK mini IV)')).toEqual({ name: 'MIDIOUT5 (MPK mini IV)' })
    expect(findOutPort(ports, 'MIDIOUT2 (MPK mini IV)')).toBeUndefined()
    expect(findOutPort(ports, 'Gone synth')).toBeUndefined()
  })
})

describe('note bytes from values that are not numbers', () => {
  it('keeps every data byte below 0x80', () => {
    for (const bytes of [noteOnBytes(1, NaN, NaN), noteOffBytes(1, NaN), noteOnBytes(1, Infinity, -Infinity)]) {
      expect(bytes.slice(1).every((byte) => Number.isInteger(byte) && byte >= 0 && byte < 0x80)).toBe(true)
    }
    expect(noteOnBytes(1, NaN, NaN)[2]).toBe(1)
  })
})

describe('the effects button of a track', () => {
  it('is quiet for plain modulation and no MIDI out, including a bad saved wheel', () => {
    expect(trackFx({})).toEqual({ wheel: null, midi: null })
    expect(trackFx({ wheel: 'mod' })).toEqual({ wheel: null, midi: null })
    expect(trackFx({ wheel: 'warp' as never })).toEqual({ wheel: null, midi: null })
  })

  it('names the wheel effect and the MIDI out mode in use', () => {
    expect(trackFx({ wheel: 'strum' })).toEqual({ wheel: 'strum', midi: null })
    expect(trackFx({ midiOut: { port: 'Synth', channel: 2, mode: 'external' } })).toEqual({ wheel: null, midi: 'external' })
    expect(trackFx({ wheel: 'stutter', midiOut: { port: 'Synth', channel: 1, mode: 'both' } })).toEqual({ wheel: 'stutter', midi: 'both' })
  })
})
