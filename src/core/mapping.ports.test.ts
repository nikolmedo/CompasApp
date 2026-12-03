import { describe, expect, it } from 'vitest'
import { isScreenPort } from './mapping'

describe('isScreenPort: where the MPK screen and pad lights are sent', () => {
  it('takes the DAW output port of an MPK mini, on Windows and on macOS', () => {
    expect(isScreenPort('MIDIOUT2 (MPK mini IV)')).toBe(true)
    expect(isScreenPort('MPK mini IV DAW Port')).toBe(true)
  })

  it('leaves the DAW port of another controller alone', () => {
    expect(isScreenPort('MIDIOUT2 (Launchkey)')).toBe(false)
    expect(isScreenPort('Launchkey MK3 DAW Port')).toBe(false)
  })

  it('leaves the other ports of an MPK mini alone', () => {
    expect(isScreenPort('MPK mini IV')).toBe(false)
    expect(isScreenPort('MIDIOUT3 (MPK mini IV)')).toBe(false)
    expect(isScreenPort('MPK mini IV Din Port')).toBe(false)
  })
})
