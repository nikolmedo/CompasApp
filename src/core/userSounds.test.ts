import { describe, expect, it } from 'vitest'
import { pickZone, type SampleBank } from './samples'
import { noteNumber, parseDecentSampler, parseSfz } from './userSounds'

describe('SFZ', () => {
  it('reads regions with inherited opcodes, ranges, tuning and the default path', () => {
    const sfz = `
// A two-layer piano
<control> default_path=Samples\\Piano\\
#define $SOFT 63
<global> ampeg_release=0.8 volume=-6
<group> lovel=0 hivel=$SOFT
<region> sample=C4 soft.wav lokey=c4 hikey=d#4 pitch_keycenter=60 tune=-12
<region> sample=E4 soft.wav key=64 transpose=1
<group> lovel=64 hivel=127
<region> sample=C4 hard.wav lokey=48 hikey=63 pitch_keycenter=c4 loop_mode=loop_continuous loop_start=100 loop_end=44100
`
    const parsed = parseSfz(sfz)
    expect(parsed.release).toBe(0.8)
    expect(parsed.zones).toEqual([
      { file: 'Samples/Piano/C4 soft.wav', root: 60, layer: 0, tune: 12, keys: [60, 63], vels: [0, 63], gain: 0.501 },
      { file: 'Samples/Piano/E4 soft.wav', root: 64, layer: 0, tune: -100, keys: [64, 64], vels: [0, 63], gain: 0.501 },
      { file: 'Samples/Piano/C4 hard.wav', root: 60, layer: 0, keys: [48, 63], vels: [64, 127], gain: 0.501, loopFrames: [100, 44100] },
    ])
  })

  it('skips release triggers, generated sounds and regions without a sample, and defaults the root to 60', () => {
    const parsed = parseSfz('<region> sample=*sine\n<region> trigger=release sample=rel.wav\n<region> lokey=10\n<region> sample=a.flac')
    expect(parsed.zones).toEqual([{ file: 'a.flac', root: 60, layer: 0, keys: [0, 127], vels: [0, 127] }])
    expect(parsed.release).toBe(0.25)
  })

  it('skips keyswitch regions (hikey=-1) and block comments, and keeps first and legato triggers', () => {
    const parsed = parseSfz(`/* <region> sample=x.wav */ <region> sample=ks.wav lokey=-1 hikey=-1
<region> sample=a.wav key=60 trigger=first
<region> sample=b.wav key=62 trigger=release_key`)
    expect(parsed.zones.map((zone) => zone.file)).toEqual(['a.wav'])
  })

  it('names notes with c4 as 60, sharps and flats', () => {
    expect([noteNumber('c4'), noteNumber('C#4'), noteNumber('db4'), noteNumber('a-1'), noteNumber('72'), noteNumber('x')]).toEqual([60, 61, 61, 9, 72, undefined])
  })
})

describe('Decent Sampler', () => {
  it('reads samples with attributes inherited from groups and group', () => {
    const xml = `<?xml version="1.0"?>
<DecentSampler>
  <ui><keyboard/></ui>
  <groups release="1.2" volume="-6dB">
    <group loVel="0" hiVel="90" tuning="0.5">
      <sample path="Samples/C3 &amp; soft.wav" rootNote="48" loNote="40" hiNote="52"/>
      <sample path='Samples/E3.wav' rootNote="52" loNote="53" hiNote="56" loopEnabled="true" loopStart="10" loopEnd="20" />
    </group>
    <group volume="0.5">
      <sample path="Samples/C3 hard.wav" rootNote="48"></sample>
    </group>
  </groups>
</DecentSampler>`
    const parsed = parseDecentSampler(xml)
    expect(parsed.release).toBe(1.2)
    expect(parsed.zones).toEqual([
      { file: 'Samples/C3 & soft.wav', root: 48, layer: 0, tune: -50, keys: [40, 52], vels: [0, 90], gain: 0.501 },
      { file: 'Samples/E3.wav', root: 52, layer: 0, tune: -50, keys: [53, 56], vels: [0, 90], gain: 0.501, loopFrames: [10, 20] },
      { file: 'Samples/C3 hard.wav', root: 48, layer: 0, keys: [0, 127], vels: [0, 127], gain: 0.5 },
    ])
  })
})

describe('Decent Sampler entities', () => {
  it('keeps a sample whose attribute holds an invalid character reference', () => {
    expect(parseDecentSampler('<sample path="a&#99999999;.wav" rootNote="60"/>').zones.map((zone) => zone.file)).toEqual(['a&#99999999;.wav'])
  })
})

describe('ranged zones', () => {
  const bank: SampleBank = {
    source: 'user',
    layers: 1,
    zones: [
      { file: 'soft.wav', root: 60, layer: 0, keys: [48, 71], vels: [0, 63] },
      { file: 'hard.wav', root: 60, layer: 0, keys: [48, 71], vels: [64, 127] },
      { file: 'high.wav', root: 84, layer: 0, keys: [72, 96], vels: [0, 127] },
    ],
  }

  it('plays the region whose key and velocity ranges hold the note', () => {
    expect(pickZone(bank, 62, 0.3)?.zone.file).toBe('soft.wav')
    expect(pickZone(bank, 62, 0.9)?.zone.file).toBe('hard.wav')
    expect(pickZone(bank, 80, 0.9)?.zone.file).toBe('high.wav')
    expect(pickZone(bank, 62, 0.3)?.rate).toBeCloseTo(2 ** (2 / 12))
  })

  it('falls back to the nearest root outside every range', () => {
    expect(pickZone(bank, 100, 0.5)?.zone.file).toBe('high.wav')
  })

  it('keeps the layer split of banks without ranges', () => {
    const plain: SampleBank = { source: 'VCSL', layers: 2, zones: [{ file: 'a', root: 60, layer: 0 }, { file: 'b', root: 60, layer: 1 }] }
    expect([pickZone(plain, 60, 0.2)?.zone.file, pickZone(plain, 60, 0.8)?.zone.file]).toEqual(['a', 'b'])
  })
})
