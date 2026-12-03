import { describe, expect, it } from 'vitest'
import { bankFiles, layerFor, pickZone, type SampleBank } from './samples'

const piano: SampleBank = {
  source: 'VCSL',
  layers: 2,
  zones: [
    { file: 'p/48-0.ogg', root: 48, layer: 0 },
    { file: 'p/51-0.ogg', root: 51, layer: 0, tune: 20 },
    { file: 'p/48-1.ogg', root: 48, layer: 1 },
    { file: 'p/51-1.ogg', root: 51, layer: 1 },
  ],
}

describe('layerFor', () => {
  it('splits the velocity range evenly between the layers', () => {
    expect(layerFor(0.1, 2)).toBe(0)
    expect(layerFor(0.49, 2)).toBe(0)
    expect(layerFor(0.5, 2)).toBe(1)
    expect(layerFor(1, 2)).toBe(1)
    expect(layerFor(1, 3)).toBe(2)
    expect(layerFor(0, 1)).toBe(0)
  })
})

describe('pickZone', () => {
  it('plays a recorded note at its own speed', () => {
    const pick = pickZone(piano, 48, 0.2)
    expect(pick?.zone.file).toBe('p/48-0.ogg')
    expect(pick?.rate).toBe(1)
  })

  it('takes the nearest root and repitches it by the semitone gap', () => {
    const pick = pickZone(piano, 50, 0.2)
    expect(pick?.zone.root).toBe(51)
    expect(pick?.rate).toBeCloseTo(2 ** ((50 - 51) / 12 - 20 / 1200), 10)
  })

  it('on a tie, bends a higher recording down, which sounds more natural than stretching one up', () => {
    // 49.5 is not a note; 49 is 1 from 48 and 2 from 51, 50 is the other way.
    expect(pickZone(piano, 49, 0.2)?.zone.root).toBe(48)
    const even: SampleBank = { source: 'VCSL', layers: 1, zones: [{ file: 'a', root: 48, layer: 0 }, { file: 'b', root: 52, layer: 0 }] }
    expect(pickZone(even, 50, 0.5)?.zone.root).toBe(52)
  })

  it('a loud note uses the loud layer', () => {
    expect(pickZone(piano, 48, 0.9)?.zone.file).toBe('p/48-1.ogg')
  })

  it('compensates the measured tuning of a recording', () => {
    expect(pickZone(piano, 51, 0.2)?.rate).toBeCloseTo(2 ** (-20 / 1200), 10)
  })

  it('falls back to the nearest layer that has recordings', () => {
    const sparse: SampleBank = { source: 'VSCO', layers: 3, zones: [{ file: 'soft', root: 60, layer: 0 }, { file: 'loud', root: 60, layer: 2 }] }
    expect(pickZone(sparse, 60, 0.5)?.zone.file).toBe('soft')
    expect(pickZone(sparse, 60, 0.95)?.zone.file).toBe('loud')
  })

  it('cycles round robins on repeated hits of the same layer', () => {
    const snare: SampleBank = {
      source: 'VCSL',
      layers: 1,
      zones: [{ file: 'rr0', root: 60, layer: 0 }, { file: 'rr1', root: 60, layer: 0 }],
    }
    expect(pickZone(snare, 60, 0.5, 0)?.zone.file).toBe('rr0')
    expect(pickZone(snare, 60, 0.5, 1)?.zone.file).toBe('rr1')
    expect(pickZone(snare, 60, 0.5, 2)?.zone.file).toBe('rr0')
  })

  it('an empty bank has nothing to play', () => {
    expect(pickZone({ source: 'VCSL', layers: 1, zones: [] }, 60, 0.5)).toBeUndefined()
  })
})

describe('bankFiles', () => {
  it('lists every file of a bank once', () => {
    expect(bankFiles(piano)).toEqual(['p/48-0.ogg', 'p/51-0.ogg', 'p/48-1.ogg', 'p/51-1.ogg'])
  })
})
