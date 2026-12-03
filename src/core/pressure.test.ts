import { describe, expect, it } from 'vitest'
import { pressureGain, repeatVelocity } from './pressure'

describe('pad pressure', () => {
  it('keeps a held chord at its level when the finger rests, swells it when pressed and fades it when eased off', () => {
    expect(pressureGain(0.5)).toBe(1)
    expect(pressureGain(1)).toBe(1.5)
    expect(pressureGain(0)).toBe(0.5)
    expect(pressureGain(2)).toBe(1.5)
    expect(pressureGain(-1)).toBe(0.5)
  })

  it('sets how hard a held pad repeats once it reports pressure', () => {
    expect(repeatVelocity(undefined, 0.7)).toBe(0.7)
    expect(repeatVelocity(0, 0.7)).toBe(0.7)
    expect(repeatVelocity(0.95, 0.7)).toBe(0.95)
  })
})
