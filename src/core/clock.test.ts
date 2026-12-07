import { describe, expect, it } from 'vitest'
import { clockPorts, isClockOutTo, isClockSource, METRONOME_NOTES, metronomeMessages, metronomeNote, nextTempo, phaseShift, pulseTempo, PULSES_PER_BEAT } from './clock'
import { clockBpm, parseMidi } from './mapping'

/** Pulse arrival times (ms) at a tempo, starting at `start`, with an optional per-pulse offset. */
const pulses = (bpm: number, count: number, offset: (i: number) => number = () => 0, start = 1000) =>
  Array.from({ length: count }, (_, i) => start + (i * 60_000) / (bpm * PULSES_PER_BEAT) + offset(i))

describe('tempo from clock pulses', () => {
  it('reads a steady clock exactly', () => {
    expect(pulseTempo(pulses(120, 49))).toBeCloseTo(120, 6)
    expect(pulseTempo(pulses(97.5, 30))).toBeCloseTo(97.5, 6)
  })

  it('stays within half a beat per minute when every pulse arrives up to 3 ms early or late', () => {
    // A fixed pattern of offsets, the size of the jitter the page and the MIDI driver add.
    const jitter = (i: number) => [3, -2, 1, -3, 0, 2, -1, 3, -3, 1][i % 10]
    for (const bpm of [80, 120, 174]) expect(Math.abs(pulseTempo(pulses(bpm, 49, jitter))! - bpm)).toBeLessThan(0.5)
  })

  it('is not moved by one late pulse', () => {
    const late = pulses(120, 49, (i) => (i === 30 ? 8 : 0))
    expect(Math.abs(pulseTempo(late)! - 120)).toBeLessThan(0.3)
  })

  it('waits for a whole beat of pulses', () => {
    expect(pulseTempo([])).toBeNull()
    expect(pulseTempo(pulses(120, PULSES_PER_BEAT))).toBeNull()
    expect(pulseTempo(pulses(120, PULSES_PER_BEAT + 1))).toBeCloseTo(120, 6)
  })

  it('gives no tempo for pulses that do not move forward', () => {
    expect(pulseTempo(Array(30).fill(500))).toBeNull()
  })

  it('still reads the device tempo the old way for the tempo display (clockBpm)', () => {
    expect(clockBpm(pulses(120, 25))).toBeCloseTo(120, 6)
    expect(clockBpm(pulses(120, 24))).toBeNull()
  })
})

describe('following a tempo', () => {
  it('moves to the rounded tempo when it is clearly another one', () => {
    expect(nextTempo(120, 121)).toBe(121)
    expect(nextTempo(120, 97.2)).toBe(97)
  })

  it('keeps the tempo for small wobbles around it', () => {
    expect(nextTempo(120, 120.4)).toBeNull()
    expect(nextTempo(120, 119.5)).toBeNull()
    expect(nextTempo(120, 120.55)).toBeNull()
  })
})

describe('phase of the followed clock', () => {
  it('pulls a small error in a quarter at a time', () => {
    expect(phaseShift(0.04)).toBeCloseTo(0.01)
    expect(phaseShift(-0.08)).toBeCloseTo(-0.02)
  })

  it('jumps straight to a large error (a position change or lost pulses)', () => {
    expect(phaseShift(0.3)).toBe(0.3)
    expect(phaseShift(-2)).toBe(-2)
  })
})

describe('song position pointer', () => {
  it('reads sixteenths from the two data bytes, least significant first', () => {
    expect(parseMidi([0xf2, 0x10, 0x01])).toEqual({ type: 'position', sixteenths: 144 })
    expect(parseMidi([0xf2, 0x00, 0x00])).toEqual({ type: 'position', sixteenths: 0 })
    expect(parseMidi([0xf2, 0x7f, 0x7f])).toEqual({ type: 'position', sixteenths: 16383 })
  })

  it('still reads start, continue, stop and clock as before', () => {
    expect(parseMidi([0xfa])).toEqual({ type: 'start' })
    expect(parseMidi([0xfb])).toEqual({ type: 'continue' })
    expect(parseMidi([0xfc])).toEqual({ type: 'stop' })
    expect(parseMidi([0xf8])).toEqual({ type: 'clock' })
  })
})

describe('MIDI metronome', () => {
  it('plays note 76 on the bar and 77 on the other beats, on channel 10', () => {
    expect(METRONOME_NOTES).toEqual({ bar: 76, beat: 77, channel: 10 })
    expect([0, 1, 2, 3, 4, 5, 8].map(metronomeNote)).toEqual([76, 77, 77, 77, 76, 77, 76])
  })

  it('sends a note on and its note off on channel 10', () => {
    expect(metronomeMessages(0)).toEqual({ on: [0x99, 76, 100], off: [0x89, 76, 0] })
    expect(metronomeMessages(3)).toEqual({ on: [0x99, 77, 100], off: [0x89, 77, 0] })
  })

  it('treats the count-in beats like any other bar', () => {
    expect([-4, -3, -2, -1].map(metronomeNote)).toEqual([76, 77, 77, 77])
  })
})

describe('where the clock goes', () => {
  const ports = [
    { name: 'MPK mini IV' },
    { name: 'MIDIOUT2 (MPK mini IV)' },
    { name: 'MIDIOUT3 (MPK mini IV)' },
    { name: 'MIDIOUT5 (MPK mini IV)' },
    { name: 'Other synth' },
  ]

  it('goes to the performance ports by default, as before: the MPK port 1 and other devices, never the control ports', () => {
    expect(clockPorts(ports, 'performance').map((p) => p.name)).toEqual(['MPK mini IV', 'Other synth'])
  })

  it('can go to the DIN port alone, or to both', () => {
    expect(clockPorts(ports, 'din').map((p) => p.name)).toEqual(['MIDIOUT5 (MPK mini IV)'])
    expect(clockPorts(ports, 'both').map((p) => p.name)).toEqual(['MPK mini IV', 'MIDIOUT5 (MPK mini IV)', 'Other synth'])
  })
})

describe('clock settings', () => {
  it('knows its choices and nothing else', () => {
    expect(['internal', 'follow'].every(isClockSource)).toBe(true)
    expect(['performance', 'din', 'both'].every(isClockOutTo)).toBe(true)
    for (const bad of ['', 'Follow', 'usb', 1, null, undefined, 'constructor']) {
      expect(isClockSource(bad)).toBe(false)
      expect(isClockOutTo(bad)).toBe(false)
    }
  })
})

describe('clock follow regressions', () => {
  it('keeps the app tempo range: a clock above 240 or below 30 BPM is no change at the limit', () => {
    expect(nextTempo(240, 400)).toBeNull()
    expect(nextTempo(30, 10)).toBeNull()
    expect(nextTempo(200, 400)).toBe(240)
    expect(nextTempo(60, 10)).toBe(30)
  })

  it('reads the tempo across one missing pulse', () => {
    const times = pulses(120, 50)
    times.splice(30, 1)
    expect(pulseTempo(times)).toBeCloseTo(120, 3)
  })

  it('gives no tempo for identical timestamps', () => {
    expect(pulseTempo(Array(49).fill(1234))).toBeNull()
  })

  it('ignores a Song Position Pointer without both data bytes', () => {
    expect(parseMidi([0xf2])).toBeNull()
    expect(parseMidi([0xf2, 1])).toBeNull()
  })
})
