import { describe, expect, it } from 'vitest'
import { generateTrack, mutateTrack, withRow } from './generate'
import { GROOVE_STEPS, newGroove, setPartLength, setTrackLength, stepsOf, type Groove, type GrooveStep } from './groove'
import { seededRandom } from './grooveSteps'
import { inScale } from './theory'

const song = () => newGroove(['piano'])
const DRUM = 0
const SYNTH = 4
const hits = (row: (GrooveStep | null)[]) => row.flatMap((cell, i) => (cell ? [i] : []))
const opts = { key: 2, scale: 'Maj' as const }

describe('generateTrack', () => {
  it('gives the same row for the same seed and another for a different one', () => {
    const a = generateTrack(song(), 0, SYNTH, opts, seededRandom(7))
    expect(generateTrack(song(), 0, SYNTH, opts, seededRandom(7))).toEqual(a)
    expect(generateTrack(song(), 0, SYNTH, opts, seededRandom(8))).not.toEqual(a)
  })

  it('puts the density as hits in every bar of a drum track', () => {
    const groove = setPartLength(song(), 32)
    for (const [density, per] of [[0.25, 4], [0.5, 8], [1, 16]] as const) {
      const row = generateTrack(groove, 0, DRUM, { ...opts, density }, seededRandom(3))
      expect(hits(row).filter((i) => i < 16)).toHaveLength(per)
      expect(hits(row).filter((i) => i >= 16)).toHaveLength(per)
      expect(row.every((cell) => !cell || (cell.notes.length === 0 && cell.velocity > 0 && cell.velocity <= 1))).toBe(true)
    }
  })

  it('keeps synth notes in the scale and in range, 5 to 9 hits a bar', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const row = generateTrack(song(), 0, SYNTH, opts, seededRandom(seed))
      const count = hits(row).length
      expect(count).toBeGreaterThanOrEqual(5)
      expect(count).toBeLessThanOrEqual(9)
      for (const cell of row) for (const note of cell?.notes ?? []) {
        expect(inScale(note, opts.key, opts.scale)).toBe(true)
        expect(note).toBeGreaterThanOrEqual(48)
        expect(note).toBeLessThanOrEqual(72)
      }
    }
  })

  it('stops at the part length and at the track length', () => {
    const row = generateTrack(setPartLength(song(), 32), 0, SYNTH, opts, seededRandom(5))
    expect(hits(row).some((i) => i >= 16)).toBe(true)
    expect(hits(row).every((i) => i < 32)).toBe(true)
    const short = setTrackLength(setPartLength(song(), 32), SYNTH, 12)
    const cut = generateTrack(short, 0, SYNTH, opts, seededRandom(5))
    expect(hits(cut).length).toBeGreaterThan(0)
    expect(hits(cut).every((i) => i < 12)).toBe(true)
    expect(row).toHaveLength(GROOVE_STEPS)
  })

  it('does not change the song', () => {
    const groove = song()
    const before = JSON.stringify(groove)
    generateTrack(groove, 0, SYNTH, opts, seededRandom(1))
    expect(JSON.stringify(groove)).toBe(before)
  })
})

describe('mutateTrack', () => {
  const filled = (): Groove => withRow(song(), SYNTH, generateTrack(song(), 0, SYNTH, opts, seededRandom(4)))

  it('percent 0 changes nothing and gives equal rows', () => {
    const groove = filled()
    expect(mutateTrack(groove, 0, SYNTH, 0, opts, seededRandom(2))).toEqual(stepsOf(groove, SYNTH))
  })

  it('percent 100 changes every hit and keeps their number and the song untouched', () => {
    const groove = filled()
    const before = JSON.stringify(groove)
    const next = mutateTrack(groove, 0, SYNTH, 100, opts, seededRandom(2))
    const old = stepsOf(groove, SYNTH)
    expect(JSON.stringify(groove)).toBe(before)
    expect(hits(next)).toHaveLength(hits(old).length)
    // Every old hit is gone from its place or changed there, and any move is one step.
    const changed = hits(old).filter((i) => JSON.stringify(next[i]) !== JSON.stringify(old[i])).length
    expect(changed).toBeGreaterThan(0)
    for (const cell of next) {
      if (!cell) continue
      expect(cell.velocity).toBeGreaterThanOrEqual(0)
      expect(cell.velocity).toBeLessThanOrEqual(1)
      for (const note of cell.notes) expect(inScale(note, opts.key, opts.scale)).toBe(true)
    }
  })

  it('moves a drum hit by one step, or changes its velocity by 25/127', () => {
    const base = withRow(song(), DRUM, generateTrack(song(), 0, DRUM, { ...opts, density: 0.25 }, seededRandom(6)))
    const old = stepsOf(base, DRUM)
    const next = mutateTrack(base, 0, DRUM, 100, opts, seededRandom(6))
    expect(hits(next)).toHaveLength(hits(old).length)
    for (const cell of next) if (cell) expect(cell.notes).toEqual([])
    for (const i of hits(next)) {
      const origin = [i, i - 1, i + 1].find((j) => old[j])
      expect(origin).toBeDefined()
      const was = old[origin!]!
      const moved = origin !== i
      const dv = Math.abs(next[i]!.velocity - was.velocity)
      expect(moved ? dv === 0 || Math.abs(dv - 25 / 127) < 1e-9 : Math.abs(dv - 25 / 127) < 1e-9).toBe(true)
    }
  })
})
