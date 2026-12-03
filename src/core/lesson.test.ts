import { describe, expect, it } from 'vitest'
import { advanceSequence, tendencyOf, type TimingResult } from './coach'
import { countHit, echoPlay, mergeTimings, snapshotFields } from './lesson'
import { LESSONS } from '../lessons/lessons'
import type { State } from '../state/store'

const C = 0, D = 2, E = 4, F = 5, G = 7

describe('advanceSequence', () => {
  it('keeps the first note when a wrong note equals it (S5)', () => {
    const sequence = [C, D, E, F, G]
    let position = 0
    for (const note of [60, 60, 62, 64, 65, 67]) position = advanceSequence(position, note, sequence).position
    expect(position).toBe(5)
    expect(advanceSequence(1, 60, sequence)).toEqual({ position: 1, correct: false })
  })

  it('still restarts on a plain wrong note and still completes a repeated-start sequence', () => {
    expect(advanceSequence(2, 61, [C, D, E, F, G])).toEqual({ position: 0, correct: false })
    let position = 0
    for (const note of [60, 72, 48]) position = advanceSequence(position, note, [C, C, C]).position
    expect(position).toBe(3)
    expect(advanceSequence(2, 62, [C, C, C])).toEqual({ position: 0, correct: false })
  })
})

describe('echoPlay', () => {
  const phrase = [60, 62, 64]

  it('counts a round when the phrase is played to its end (S1)', () => {
    const first = echoPlay({ round: 0, position: 0, phrase }, 60, 3)
    expect(first).toMatchObject({ position: 1, round: 0, done: false, passed: false, correct: true })
    const last = echoPlay({ round: 1, position: 2, phrase }, 64, 3)
    expect(last).toMatchObject({ position: 3, round: 2, done: true, passed: false })
    expect(echoPlay({ round: 2, position: 2, phrase }, 64, 3)).toMatchObject({ round: 3, done: true, passed: true })
  })

  it('ignores keys pressed in the gap after a completed phrase', () => {
    // The runner empties the phrase when a round completes and fills it again when the next one starts.
    expect(echoPlay({ round: 1, position: 0, phrase: [] }, 60, 3)).toBeNull()
    expect(echoPlay({ round: 1, position: 0, phrase: [] }, 62, 3)).toBeNull()
  })
})

describe('countHit', () => {
  it('adds up plain hits until the amount is reached', () => {
    const half = countHit(1, [], 0.5, 4)
    expect(half).toMatchObject({ position: 2, progress: 0.5, passed: false, slip: false, hits: [] })
    expect(countHit(3, [], 0.5, 4)).toMatchObject({ position: 4, progress: 1, passed: true })
  })

  it('judges a soft-and-loud attempt and starts a new one after a full attempt', () => {
    const flat = countHit(3, [0.5, 0.5, 0.5], 0.5, 4, 0.2)
    expect(flat).toMatchObject({ position: 4, passed: false, slip: true, hits: [0.5, 0.5, 0.5, 0.5] })
    const varied = countHit(3, [0.2, 0.5, 0.5], 0.9, 4, 0.2)
    expect(varied).toMatchObject({ position: 4, passed: true, slip: false })
    const again = countHit(4, [0.5, 0.5, 0.5, 0.5], 0.7, 4, 0.2)
    expect(again).toMatchObject({ position: 1, progress: 0.25, hits: [0.7], passed: false })
  })
})

describe('mergeTimings', () => {
  const part = (matched: number, missed: number, extra: number, meanOffsetMs: number, score: number): TimingResult =>
    ({ matched, missed, extra, meanOffsetMs, score, tendency: 'steady' })

  it('weights score by targets and offset by matched hits', () => {
    const merged = mergeTimings([
      { result: part(4, 0, 0, -80, 100), targets: 4 },
      { result: part(2, 2, 1, 40, 50), targets: 4 },
    ])
    expect(merged).toEqual({ matched: 6, missed: 2, extra: 1, meanOffsetMs: -40, score: 75, tendency: 'early' })
  })

  it('is empty and steady when nothing was expected', () => {
    expect(mergeTimings([])).toEqual({ matched: 0, missed: 0, extra: 0, meanOffsetMs: 0, score: 0, tendency: 'steady' })
  })
})

describe('tendencyOf', () => {
  it('calls offsets beyond 25 ms early or late and the rest steady', () => {
    expect(tendencyOf(-26)).toBe('early')
    expect(tendencyOf(26)).toBe('late')
    expect(tendencyOf(-25)).toBe('steady')
    expect(tendencyOf(25)).toBe('steady')
  })
})

describe('snapshotFields', () => {
  it('keeps the current value of every field any setup touches (S3)', () => {
    const state = { key: 5, scale: 'Min P', arpOn: true, latch: true, bpm: 100 }
    expect(snapshotFields(state, [{ key: 0 }, { arpOn: false, scale: 'Maj' }, { key: 9 }])).toEqual({ key: 5, scale: 'Min P', arpOn: true })
  })
})

describe('lessons: state steps need an action after they begin (S2)', () => {
  const note = { note: 36, velocity: 1, time: 0 }
  const notes = (n: number) => Array.from({ length: n }, () => note)
  const track = (kind: 'drums' | 'keys', n: number) => ({ id: kind + n, kind, notes: notes(n) })
  const busy = {
    noteRepeat: true, scaleOn: true, chordOn: true, arpOn: true, latch: true,
    tracks: [track('drums', 8), track('keys', 3), track('keys', 3)],
  } as unknown as State
  const steps = LESSONS.flatMap((lesson) => lesson.steps.map((step, index) => ({ id: `${lesson.id}#${index}`, step })))
    .filter((entry) => entry.step.check.kind === 'state')

  it('finds every state step', () => {
    expect(steps.map((entry) => entry.id)).toEqual(['hats#1', 'scale#0', 'chords#1', 'arp#0', 'arp#2', 'loop#0', 'loop#1', 'loop#2'])
  })

  it('does not pass right after its setup, even when everything was already on or recorded', () => {
    for (const { id, step } of steps) {
      if (step.check.kind !== 'state') continue
      const begun = { ...busy, ...step.setup } as State
      expect(step.check.check(begun, begun), id).toBe(false)
    }
  })

  it('counts only notes recorded after the loop steps began', () => {
    const [drums, chords, bass] = ['loop#0', 'loop#1', 'loop#2'].map((id) => {
      const check = steps.find((entry) => entry.id === id)!.step.check
      if (check.kind !== 'state') throw new Error('not a state step')
      return check.check
    })
    const grown = (track: number, extra: number) =>
      ({ ...busy, tracks: busy.tracks.map((t, i) => (i === track ? { ...t, notes: notes(t.notes.length + extra) } : t)) }) as State
    expect(drums(grown(0, 3), busy)).toBe(false)
    expect(drums(grown(0, 4), busy)).toBe(true)
    expect(chords(grown(1, 1), busy)).toBe(true)
    expect(chords(grown(0, 1), busy)).toBe(false)
    expect(bass(grown(2, 1), busy)).toBe(true)
  })

  it('can still be completed from an empty loop', () => {
    const empty = { ...busy, tracks: [track('drums', 0), track('keys', 0), track('keys', 0)] } as unknown as State
    const after = (tracks: ReturnType<typeof track>[]) => ({ ...empty, tracks }) as unknown as State
    const check = (id: string) => {
      const c = steps.find((entry) => entry.id === id)!.step.check
      if (c.kind !== 'state') throw new Error('not a state step')
      return c.check
    }
    expect(check('loop#0')(after([track('drums', 4), track('keys', 0), track('keys', 0)]), empty)).toBe(true)
    const withChords = after([track('drums', 4), track('keys', 2), track('keys', 0)])
    expect(check('loop#1')(withChords, after([track('drums', 4), track('keys', 0), track('keys', 0)]))).toBe(true)
    expect(check('loop#2')(after([track('drums', 4), track('keys', 2), track('keys', 2)]), withChords)).toBe(true)
    expect(check('hats#1')({ ...empty, noteRepeat: true } as State, empty)).toBe(true)
  })
})
