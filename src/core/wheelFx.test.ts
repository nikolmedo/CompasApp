import { describe, expect, it } from 'vitest'
import { newGroove, validateGroove } from './groove'
import { validateLoop, type Track } from './loop'
import {
  WHEEL_MODES,
  densityDivision,
  isWheelMode,
  shimmerEchoes,
  strumNotes,
  stutterBeats,
  swellRamp,
  swellVelocity,
  wheelOf,
  wheelSteps,
} from './wheelFx'

const SPB = 0.5 // 120 bpm

describe('wheel modes', () => {
  it('lists the modes and reads a missing or unknown one as mod', () => {
    expect(WHEEL_MODES).toEqual(['mod', 'strum', 'swell', 'shimmer', 'density', 'stutter'])
    expect(isWheelMode('strum')).toBe(true)
    expect(isWheelMode('glide')).toBe(false)
    expect(wheelOf({})).toBe('mod')
    expect(wheelOf({ wheel: 'shimmer' })).toBe('shimmer')
    expect(wheelOf({ wheel: 'bogus' as never })).toBe('mod')
  })
  it('steps(w, n) = w * (n + 1) / 128, floored', () => {
    expect(wheelSteps(0, 4)).toBe(0)
    expect(wheelSteps(26, 4)).toBe(1)
    expect(wheelSteps(64, 4)).toBe(2)
    expect(wheelSteps(127, 4)).toBe(4)
    expect(wheelSteps(127, 3)).toBe(3)
    expect(wheelSteps(127, 2)).toBe(2)
  })
})

describe('strum', () => {
  const chord = [64, 60, 67]
  it('is identity at wheel 0', () => {
    expect(strumNotes(chord, 0, SPB, 0)).toEqual([
      { note: 60, delay: 0 },
      { note: 64, delay: 0 },
      { note: 67, delay: 0 },
    ])
  })
  it('spreads the notes by up to a 1/32 note (an eighth of a beat) per gap', () => {
    const max = strumNotes(chord, 127, SPB, 0)
    const gap = SPB / 8
    expect(max.map((n) => n.note)).toEqual([60, 64, 67])
    expect(max[1].delay).toBeCloseTo(gap)
    expect(max[2].delay).toBeCloseTo(2 * gap)
    const mid = strumNotes(chord, 64, SPB, 0)
    expect(mid[1].delay).toBeCloseTo((gap * 64) / 127)
  })
  it('alternates up and down strokes from wheel 96', () => {
    expect(strumNotes(chord, 95, SPB, 1).map((n) => n.note)).toEqual([60, 64, 67])
    expect(strumNotes(chord, 96, SPB, 0).map((n) => n.note)).toEqual([60, 64, 67])
    expect(strumNotes(chord, 96, SPB, 1).map((n) => n.note)).toEqual([67, 64, 60])
    expect(strumNotes(chord, 96, SPB, 1)[0].delay).toBe(0)
    expect(strumNotes(chord, 96, SPB, 2).map((n) => n.note)).toEqual([60, 64, 67])
  })
  it('leaves a single note alone', () => {
    expect(strumNotes([60], 127, SPB, 1)).toEqual([{ note: 60, delay: 0 }])
  })
})

describe('swell', () => {
  it('keeps the velocity at wheel 0 and scales 128 down to 85 at the top', () => {
    expect(swellVelocity(0.8, 0)).toBe(0.8)
    expect(swellVelocity(1, 127)).toBeCloseTo(85 / 128, 2)
    expect(swellVelocity(1, 64)).toBeLessThan(1)
    expect(swellVelocity(1, 64)).toBeGreaterThan(85 / 128)
  })
  it('ramps the volume quadratically over up to one bar, none at wheel 0', () => {
    expect(swellRamp(0, 2)).toBeNull()
    const ramp = swellRamp(127, 2)!
    expect(ramp.seconds).toBeCloseTo(2)
    expect(ramp.points[0]).toEqual({ at: 0, gain: 0 })
    expect(ramp.points[ramp.points.length - 1]).toEqual({ at: 1, gain: 1 })
    const half = ramp.points.find((p) => Math.abs(p.at - 0.5) < 1e-9)!
    expect(half.gain).toBeCloseTo(0.25)
    expect(swellRamp(64, 2)!.seconds).toBeCloseTo((2 * 64) / 127)
  })
})

describe('shimmer', () => {
  it('has no echoes at wheel 0', () => {
    expect(shimmerEchoes([60], 0, 0.8, SPB)).toEqual([])
  })
  it('adds 1 to 3 echoes at +12, +19, +24 on eighths, ~3/4 velocity fading', () => {
    const one = shimmerEchoes([60], 42, 0.8, SPB)
    expect(one).toHaveLength(1)
    expect(one[0].note).toBe(72)
    expect(one[0].delay).toBeCloseTo(SPB / 2)
    expect(one[0].velocity).toBeCloseTo(0.8 * 0.75)
    const three = shimmerEchoes([60, 64], 127, 0.8, SPB)
    expect(three.map((e) => e.note)).toEqual([72, 76, 79, 83, 84, 88])
    expect(three.map((e) => e.delay)).toEqual([SPB / 2, SPB / 2, SPB, SPB, 1.5 * SPB, 1.5 * SPB])
    expect(three[2].velocity).toBeLessThan(three[0].velocity)
    expect(three[4].velocity).toBeLessThan(three[2].velocity)
  })
  it('drops echoes above MIDI 127', () => {
    expect(shimmerEchoes([120], 127, 0.8, SPB).map((e) => e.note)).toEqual([])
  })
})

describe('density', () => {
  it('doubles the division up to twice as the wheel rises and clamps at 1/32', () => {
    expect(densityDivision('1/8', 0)).toBe('1/8')
    expect(densityDivision('1/8', 64)).toBe('1/16')
    expect(densityDivision('1/8', 127)).toBe('1/32')
    expect(densityDivision('1/16', 127)).toBe('1/32')
    expect(densityDivision('1/32', 127)).toBe('1/32')
    expect(densityDivision('1/8T', 127)).toBe('1/32T')
    expect(densityDivision('1/4', 127)).toBe('1/16')
  })
})

describe('stutter', () => {
  it('is off at wheel 0 and picks 1/4, 1/8, 1/16, 1/32 by wheel step', () => {
    expect(stutterBeats(0)).toBeNull()
    expect(stutterBeats(26)).toBe(1)
    expect(stutterBeats(52)).toBe(0.5)
    expect(stutterBeats(77)).toBe(0.25)
    expect(stutterBeats(103)).toBe(0.125)
    expect(stutterBeats(102)).toBe(0.25)
    expect(stutterBeats(127)).toBe(0.125)
  })
})

describe('saved wheel mode', () => {
  const keys = (extra: object = {}) => ({ id: 'keys1', kind: 'keys', sound: 'epiano', volume: 0.8, muted: false, notes: [], ...extra })
  const drums = { id: 'drums', kind: 'drums', sound: '808', volume: 0.8, muted: false, notes: [] }
  const loopWheel = (extra: object) => wheelOf(validateLoop({ bars: 2, tracks: [drums, keys(extra)] }).tracks![1] as Track)

  it('a loop layer saved without a wheel loads as mod, an unknown value too, a known one is kept', () => {
    expect(loopWheel({})).toBe('mod')
    expect(loopWheel({ wheel: 'glide' })).toBe('mod')
    expect(loopWheel({ wheel: 42 })).toBe('mod')
    expect(loopWheel({ wheel: 'strum' })).toBe('strum')
    expect(validateLoop({ bars: 2, tracks: [drums, keys({ wheel: 'mod' })] }).tracks![1]).not.toHaveProperty('wheel')
  })

  it('a Groove synth track saved without a wheel loads as mod, an unknown value too, a known one is kept', () => {
    const base = JSON.parse(JSON.stringify(newGroove(['epiano'])))
    const index = base.tracks.findIndex((t: { kind: string }) => t.kind === 'synth')
    const wheelAt = (value: unknown) => {
      const raw = JSON.parse(JSON.stringify(base))
      if (value !== undefined) raw.tracks[index].wheel = value
      return wheelOf(validateGroove(raw)!.tracks[index])
    }
    expect(wheelAt(undefined)).toBe('mod')
    expect(wheelAt('nope')).toBe('mod')
    expect(wheelAt('stutter')).toBe('stutter')
  })
})
