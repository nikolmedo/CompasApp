import { describe, expect, it } from 'vitest'
import { addPart, addSlot, grooveEvents, withoutRecorded, partChanges, heldNotes, newGroove, positionAt, setPartLength, setStepNotes, setStepOptions, setTrackLength, setTrackSwing, sharedNotes, stepsOf, toggleHit, trackLength, validateGroove, type Groove, type GrooveStep } from './groove'
import { ACCENT_BOOST } from './grooveSteps'

/** Events as plain tuples, so a whole song's output reads in one assertion. */
const tuples = (groove: Groove, from: number, to: number, mode: 'part' | 'song') =>
  grooveEvents(groove, from, to, mode).map((e) => `${e.step} ${e.track.id} ${e.part} ${e.notes.join('+')} ${e.velocity} ${e.gate}`)

const row = (filled: Record<number, unknown>) => Array.from({ length: 64 }, (_, i) => filled[i] ?? null)
const emptyRow = (): (GrooveStep | null)[] => Array.from({ length: 64 }, () => null)

/** A song as saved before step options, track swing and track length existed: no seed, no new fields. */
const OLD_SONG = {
  kit: '808',
  tracks: [
    { id: 'drum1', kind: 'drums', pad: 0, sound: '', muted: false },
    { id: 'drum2', kind: 'drums', pad: 1, sound: '', muted: false },
    { id: 'synth1', kind: 'synth', pad: 0, sound: 'epiano', muted: false },
  ],
  parts: [
    {
      name: 'A',
      length: 16,
      steps: [
        row({ 0: { notes: [], velocity: 0.9, gate: 1 }, 8: { notes: [], velocity: 0.7, gate: 1 } }),
        row({ 4: { notes: [], velocity: 0.8, gate: 1 }, 12: { notes: [], velocity: 0.8, gate: 1 } }),
        row({ 0: { notes: [60, 64], velocity: 0.6, gate: 2 }, 1: { notes: [64, 67], velocity: 0.8, gate: 1 }, 6: { notes: [62], velocity: 0.5, gate: 1 }, 7: { notes: [62], velocity: 0.5, gate: 1, split: true }, 15: { notes: [55], velocity: 0.8, gate: 4 } }),
      ],
      knobs: [null, null, null],
    },
    {
      name: 'B',
      length: 32,
      steps: [
        row({ 0: { notes: [], velocity: 1, gate: 1 }, 20: { notes: [], velocity: 0.5, gate: 1 } }),
        row({}),
        row({ 2: { notes: [48], velocity: 0.7, gate: 3 }, 3: { notes: [48], velocity: 0.7, gate: 1 }, 31: { notes: [50], velocity: 0.8, gate: 1 } }),
      ],
      knobs: [null, null, null],
    },
  ],
  part: 1,
  song: [{ part: 0, repeats: 2 }, { part: 1, repeats: 1 }],
}

describe('songs saved before step options', () => {
  it('load and play the same events as before', () => {
    const groove = validateGroove(JSON.parse(JSON.stringify(OLD_SONG)))!
    expect(groove).not.toBeNull()
    expect(tuples(groove, 0, 128, 'song')).toMatchInlineSnapshot(`
      [
        "0 drum1 0 0 0.9 1",
        "0 synth1 0 60+64 0.6 2",
        "1 synth1 0 67 0.8 1",
        "4 drum2 0 1 0.8 1",
        "6 synth1 0 62 0.5 1",
        "7 synth1 0 62 0.5 1",
        "8 drum1 0 0 0.7 1",
        "12 drum2 0 1 0.8 1",
        "15 synth1 0 55 0.8 4",
        "16 drum1 0 0 0.9 1",
        "16 synth1 0 60+64 0.6 2",
        "17 synth1 0 67 0.8 1",
        "20 drum2 0 1 0.8 1",
        "22 synth1 0 62 0.5 1",
        "23 synth1 0 62 0.5 1",
        "24 drum1 0 0 0.7 1",
        "28 drum2 0 1 0.8 1",
        "31 synth1 0 55 0.8 4",
        "32 drum1 1 0 1 1",
        "34 synth1 1 48 0.7 2",
        "52 drum1 1 0 0.5 1",
        "63 synth1 1 50 0.8 1",
        "64 drum1 0 0 0.9 1",
        "64 synth1 0 60+64 0.6 2",
        "65 synth1 0 67 0.8 1",
        "68 drum2 0 1 0.8 1",
        "70 synth1 0 62 0.5 1",
        "71 synth1 0 62 0.5 1",
        "72 drum1 0 0 0.7 1",
        "76 drum2 0 1 0.8 1",
        "79 synth1 0 55 0.8 4",
        "80 drum1 0 0 0.9 1",
        "80 synth1 0 60+64 0.6 2",
        "81 synth1 0 67 0.8 1",
        "84 drum2 0 1 0.8 1",
        "86 synth1 0 62 0.5 1",
        "87 synth1 0 62 0.5 1",
        "88 drum1 0 0 0.7 1",
        "92 drum2 0 1 0.8 1",
        "95 synth1 0 55 0.8 4",
        "96 drum1 1 0 1 1",
        "98 synth1 1 48 0.7 2",
        "116 drum1 1 0 0.5 1",
        "127 synth1 1 50 0.8 1",
      ]
    `)
    // No step options: every event starts on its step.
    expect(grooveEvents(groove, 0, 128, 'song').every((e) => e.at === e.step)).toBe(true)
    expect(groove.seed).toBe(1)
    // The mix still moves where each part starts.
    expect(partChanges(groove, 0, 128, 'song')).toEqual([{ step: 0, part: 0 }, { step: 32, part: 1 }, { step: 64, part: 0 }, { step: 96, part: 1 }])
    expect(tuples(groove, 0, 64, 'part')).toMatchInlineSnapshot(`
      [
        "0 drum1 1 0 1 1",
        "2 synth1 1 48 0.7 2",
        "20 drum1 1 0 0.5 1",
        "31 synth1 1 50 0.8 1",
        "32 drum1 1 0 1 1",
        "34 synth1 1 48 0.7 2",
        "52 drum1 1 0 0.5 1",
        "63 synth1 1 50 0.8 1",
      ]
    `)
  })
})

const fresh = (seed = 7) => newGroove(['epiano'], '808', seed)
const KICK = 0
const SYNTH = 4

describe('step probability', () => {
  it('never plays a step at 0 % and always plays one at 100 %', () => {
    let groove = toggleHit(toggleHit(fresh(), KICK, 0), 1, 4)
    groove = setStepOptions(groove, KICK, 0, { probability: 0 })
    groove = setStepOptions(groove, 1, 4, { probability: 100 })
    const events = grooveEvents(groove, 0, 16 * 50, 'part')
    expect(events.filter((e) => e.track.id === 'drum1')).toEqual([])
    expect(events.filter((e) => e.track.id === 'drum2').map((e) => e.step)).toEqual(Array.from({ length: 50 }, (_, pass) => pass * 16 + 4))
  })

  it('rolls the same way for the same seed and window, and differently between passes', () => {
    let groove = setStepNotes(fresh(), SYNTH, 3, [60])
    groove = setStepOptions(groove, SYNTH, 3, { probability: 50 })
    const steps = (g: Groove) => grooveEvents(g, 0, 16 * 64, 'part').map((e) => e.step)
    const played = steps(groove)
    expect(steps(groove)).toEqual(played)
    // Some passes play it and some do not.
    expect(played.length).toBeGreaterThan(10)
    expect(played.length).toBeLessThan(54)
    // Another seed gives another pattern.
    expect(steps({ ...groove, seed: 8 })).not.toEqual(played)
    // Scheduling a sixteenth at a time gives what one long window gives, as the live scheduler and the WAV export do.
    const oneByOne = Array.from({ length: 16 * 64 }, (_, s) => grooveEvents(groove, s, s + 1, 'part')).flat().map((e) => e.step)
    expect(oneByOne).toEqual(played)
  })

  it('keeps the options when the step gets new notes, and stores only what differs from the default', () => {
    let groove = setStepNotes(fresh(), SYNTH, 0, [60])
    groove = setStepOptions(groove, SYNTH, 0, { probability: 40, ratchet: 3, accent: true })
    groove = setStepNotes(groove, SYNTH, 0, [62], 0.5, 2)
    expect(stepsOf(groove, SYNTH)[0]).toEqual({ notes: [62], velocity: 0.5, gate: 2, probability: 40, ratchet: 3, accent: true })
    groove = setStepOptions(groove, SYNTH, 0, { probability: 100, ratchet: 1, accent: false })
    expect(stepsOf(groove, SYNTH)[0]).toEqual({ notes: [62], velocity: 0.5, gate: 2 })
    // An empty step has nothing to set.
    expect(setStepOptions(groove, SYNTH, 5, { accent: true })).toBe(groove)
  })

  it('survives a save, brought back into range', () => {
    let groove = toggleHit(fresh(), KICK, 0)
    groove = setStepOptions(groove, KICK, 0, { probability: 30, ratchet: 2, accent: true })
    const saved = JSON.parse(JSON.stringify(groove))
    expect(validateGroove(saved)?.parts[0].steps[KICK][0]).toEqual({ notes: [], velocity: 0.8, gate: 1, probability: 30, ratchet: 2, accent: true })
    expect(validateGroove(saved)?.seed).toBe(7)
    // Rounded before it is compared with the default: 99.6 % is 100 % and is not stored.
    saved.parts[0].steps[KICK][0] = { notes: [], velocity: 0.8, gate: 1, probability: 99.6, ratchet: 1.3 }
    expect(validateGroove(saved)?.parts[0].steps[KICK][0]).toEqual({ notes: [], velocity: 0.8, gate: 1 })
    saved.parts[0].steps[KICK][0] = { notes: [], velocity: 0.8, gate: 1, probability: 140, ratchet: 9, accent: 'yes' }
    saved.seed = 'x'
    expect(validateGroove(saved)?.parts[0].steps[KICK][0]).toEqual({ notes: [], velocity: 0.8, gate: 1, ratchet: 4 })
    expect(validateGroove(saved)?.seed).toBe(1)
  })
})

describe('ratchet', () => {
  it('splits a drum hit into equal hits within its step', () => {
    const groove = setStepOptions(toggleHit(fresh(), KICK, 2), KICK, 2, { ratchet: 3 })
    const events = grooveEvents(groove, 0, 16, 'part')
    expect(events.map((e) => [e.step, e.at, e.gate])).toEqual([[2, 2, 1 / 3], [2, 2 + 1 / 3, 1 / 3], [2, 2 + 2 / 3, 1 / 3]])
  })

  it('splits a synth step into equal hits within its gate', () => {
    let groove = setStepNotes(fresh(), SYNTH, 0, [60, 64], 0.8, 2)
    groove = setStepOptions(groove, SYNTH, 0, { ratchet: 2 })
    expect(grooveEvents(groove, 0, 16, 'part').map((e) => [e.at, e.notes, e.gate])).toEqual([[0, [60, 64], 1], [1, [60, 64], 1]])
  })

  it('never ties: a ratcheted step plays again, and the step after it does not hold its notes', () => {
    let groove = setStepNotes(fresh(), SYNTH, 0, [60])
    groove = setStepNotes(groove, SYNTH, 1, [60])
    groove = setStepNotes(groove, SYNTH, 2, [60])
    groove = setStepOptions(groove, SYNTH, 1, { ratchet: 2 })
    const row = stepsOf(groove, SYNTH)
    expect(heldNotes(row, 1)).toEqual([])
    expect(sharedNotes(row, 1)).toEqual([])
    expect(heldNotes(row, 2)).toEqual([])
    expect(grooveEvents(groove, 0, 16, 'part').map((e) => [e.at, e.gate])).toEqual([[0, 1], [1, 0.5], [1.5, 0.5], [2, 1]])
  })
})

describe('probability and ties', () => {
  it('a step that may not play never ties, either way', () => {
    let groove = setStepNotes(fresh(), SYNTH, 0, [60])
    groove = setStepNotes(groove, SYNTH, 1, [60])
    groove = setStepNotes(groove, SYNTH, 2, [60])
    groove = setStepOptions(groove, SYNTH, 1, { probability: 100 })
    // At 100 % the step is a plain step and still holds.
    expect(grooveEvents(groove, 0, 16, 'part').map((e) => [e.step, e.gate])).toEqual([[0, 3]])
    groove = setStepOptions(groove, SYNTH, 1, { probability: 99 })
    expect(heldNotes(stepsOf(groove, SYNTH), 1)).toEqual([])
    expect(heldNotes(stepsOf(groove, SYNTH), 2)).toEqual([])
  })
})

describe('accent', () => {
  it(`adds ${Math.round(ACCENT_BOOST * 127)} of 127 to the velocity, never past full`, () => {
    let groove = setStepNotes(toggleHit(fresh(), KICK, 0, 0.5), SYNTH, 1, [60], 0.95)
    groove = setStepOptions(setStepOptions(groove, KICK, 0, { accent: true }), SYNTH, 1, { accent: true })
    const [kick, note] = grooveEvents(groove, 0, 16, 'part')
    expect(kick.velocity).toBeCloseTo(0.5 + 25 / 127)
    expect(note.velocity).toBe(1)
  })
})

describe('track swing', () => {
  const hats = (groove: Groove, index: number) => [0, 1, 2, 3].reduce((g, step) => toggleHit(g, index, step), groove)

  it('delays every second sixteenth of a swung track, and leaves the other tracks on the grid', () => {
    let groove = hats(hats(fresh(), KICK), 1)
    groove = setTrackSwing(groove, KICK, 75)
    const at = (id: string) => grooveEvents(groove, 0, 4, 'part').filter((e) => e.track.id === id).map((e) => e.at)
    expect(at('drum1')).toEqual([0, 1.5, 2, 3.5])
    expect(at('drum2')).toEqual([0, 1, 2, 3])
    // 66 is a triplet feel: the offbeat lands two thirds into the pair.
    expect(grooveEvents(setTrackSwing(groove, KICK, 66), 1, 2, 'part')[0].at).toBeCloseTo(1.32)
  })

  it('swings by the song sixteenth, so a part change or a later pass keeps the feel', () => {
    let groove = setTrackSwing(toggleHit(toggleHit(fresh(), KICK, 1), KICK, 4), KICK, 75)
    groove = addPart(groove, 0)
    expect(grooveEvents(groove, 0, 32, 'song').filter((e) => e.track.id === 'drum1').map((e) => [e.step, e.at, e.part])).toEqual([
      [1, 1.5, 0], [4, 4, 0], [17, 17.5, 1], [20, 20, 1],
    ])
  })

  it('moves a ratchet with its step', () => {
    const groove = setTrackSwing(setStepOptions(toggleHit(fresh(), KICK, 1), KICK, 1, { ratchet: 2 }), KICK, 75)
    expect(grooveEvents(groove, 0, 16, 'part').map((e) => [e.at, e.gate])).toEqual([[1.5, 0.25], [1.75, 0.25]])
  })

  it('ends a swung step on the grid, so it never runs into the next step', () => {
    let groove = setStepNotes(fresh(), SYNTH, 1, [60], 0.8, 1)
    groove = setStepOptions(setStepNotes(groove, SYNTH, 2, [60]), SYNTH, 2, { ratchet: 2 })
    groove = setTrackSwing(groove, SYNTH, 75)
    expect(grooveEvents(groove, 0, 16, 'part').map((e) => [e.at, e.at + e.gate])).toEqual([[1.5, 2], [2, 2.5], [2.5, 3]])
  })

  it('is stored only when it swings, in range, and survives a save', () => {
    const groove = fresh()
    expect(setTrackSwing(groove, KICK, 90).tracks[KICK].swing).toBe(75)
    expect('swing' in setTrackSwing(setTrackSwing(groove, KICK, 60), KICK, 50).tracks[KICK]).toBe(false)
    expect(setTrackSwing(groove, KICK, 50)).toBe(groove)
    const saved = JSON.parse(JSON.stringify(setTrackSwing(groove, 4, 62)))
    expect(validateGroove(saved)?.tracks[4].swing).toBe(62)
    saved.tracks[4].swing = 20
    expect('swing' in validateGroove(saved)!.tracks[4]).toBe(false)
  })
})

describe('track length', () => {
  it('loops a track on its own length inside the part', () => {
    const groove = setTrackLength(toggleHit(fresh(), KICK, 0), KICK, 3)
    expect(grooveEvents(groove, 0, 16, 'part').map((e) => e.step)).toEqual([0, 3, 6, 9, 12, 15])
    // The part still ends at 16: the next pass starts the track again.
    expect(grooveEvents(groove, 16, 20, 'part').map((e) => e.step)).toEqual([16, 19])
  })

  it('gives each track its own step, and the part its own, through positionAt', () => {
    const groove = setTrackLength(fresh(), KICK, 3)
    expect(positionAt(groove, 7, 'part', KICK)).toEqual({ slot: -1, part: 0, step: 1 })
    expect(positionAt(groove, 7, 'part', 1)).toEqual({ slot: -1, part: 0, step: 7 })
    expect(positionAt(groove, 7, 'part')).toEqual({ slot: -1, part: 0, step: 7 })
    // In a song each pass of a part starts the track again.
    const song = addSlot(addPart(groove), 0)
    expect(positionAt(song, 16 + 4, 'song', KICK)).toEqual({ slot: 1, part: 1, step: 1 })
    expect(positionAt(song, 32 + 15, 'song', KICK)).toEqual({ slot: 2, part: 0, step: 0 })
  })

  it('never runs past the part, which keeps its own length', () => {
    let groove = setTrackLength(fresh(), KICK, 24)
    expect(trackLength(groove, KICK)).toBe(16)
    groove = setPartLength(groove, 32)
    expect(trackLength(groove, KICK)).toBe(24)
    expect(trackLength(groove, 1)).toBe(32)
  })

  it('never holds a note across the track wrapping round', () => {
    let groove = setStepNotes(fresh(), SYNTH, 0, [60])
    groove = setStepNotes(groove, SYNTH, 1, [60])
    groove = setTrackLength(groove, SYNTH, 2)
    expect(grooveEvents(groove, 0, 6, 'part').map((e) => [e.step, e.gate])).toEqual([[0, 2], [2, 2], [4, 2]])
  })

  it('rolls each repeat of a short track on its own', () => {
    let groove = setTrackLength(toggleHit(fresh(), KICK, 0), KICK, 1)
    groove = setStepOptions(groove, KICK, 0, { probability: 50 })
    const played = grooveEvents(groove, 0, 64, 'part').length
    expect(played).toBeGreaterThan(8)
    expect(played).toBeLessThan(56)
  })

  it('is stored only when set, in range, and survives a save', () => {
    const groove = fresh()
    expect(setTrackLength(groove, KICK, 0).tracks[KICK].length).toBe(1)
    expect('length' in setTrackLength(setTrackLength(groove, KICK, 5), KICK, 64).tracks[KICK]).toBe(false)
    expect(setTrackLength(groove, KICK, 64)).toBe(groove)
    const saved = JSON.parse(JSON.stringify(setTrackLength(groove, 4, 12)))
    expect(validateGroove(saved)?.tracks[4].length).toBe(12)
    saved.tracks[4].length = 'long'
    expect('length' in validateGroove(saved)!.tracks[4]).toBe(false)
  })
})

describe('verifier probes', () => {
  it('opens a pattern saved before parts and seeds as the same song built by hand', () => {
    const old = {
      kit: '808',
      length: 32,
      tracks: [
        { id: 'drum1', kind: 'drums', pad: 0, sound: '', muted: false, steps: row({ 0: { notes: [], velocity: 0.9, gate: 1 }, 20: { notes: [], velocity: 0.6, gate: 1 } }) },
        { id: 'synth1', kind: 'synth', pad: 0, sound: 'epiano', muted: false, steps: row({ 2: { notes: [60], velocity: 0.7, gate: 2 }, 3: { notes: [60], velocity: 0.7, gate: 1 }, 30: { notes: [64, 67], velocity: 0.8, gate: 4 } }) },
      ],
    }
    const loaded = validateGroove(JSON.parse(JSON.stringify(old)))!
    let built: Groove = { ...newGroove([], '808'), tracks: loaded.tracks, parts: [{ name: 'A', length: 32, steps: [emptyRow(), emptyRow()], knobs: [null, null] }] }
    built = toggleHit(toggleHit(built, 0, 0, 0.9), 0, 20, 0.6)
    built = setStepNotes(setStepNotes(setStepNotes(built, 1, 2, [60], 0.7, 2), 1, 3, [60], 0.7), 1, 30, [64, 67], 0.8, 4)
    expect(loaded.seed).toBe(1)
    expect(tuples(loaded, 0, 96, 'part')).toEqual(tuples(built, 0, 96, 'part'))
    expect(tuples(loaded, 0, 96, 'song')).toEqual(tuples(built, 0, 96, 'song'))
    expect(tuples(loaded, 0, 32, 'part')).toEqual(['0 drum1 0 0 0.9 1', '2 synth1 0 60 0.7 2', '20 drum1 0 0 0.6 1', '30 synth1 0 64+67 0.8 4'])
  })

  it('brings garbage back into range without throwing', () => {
    const groove = fresh()
    const cases = [
      { probability: -5, ratchet: 0, swing: 49, length: 0, seed: -3 },
      { probability: NaN, ratchet: 9, swing: 80, length: 64, seed: NaN },
      { probability: 250, ratchet: 2.5, swing: NaN, length: 1.5, seed: 2 ** 40 },
      { probability: 'x', ratchet: 'x', swing: 'x', length: 'x', seed: 'x' },
    ]
    for (const bad of cases) {
      const saved = JSON.parse(JSON.stringify(toggleHit(groove, KICK, 0)))
      saved.parts[0].steps[KICK][0] = { notes: [], velocity: 0.8, gate: 1, probability: bad.probability, ratchet: bad.ratchet }
      Object.assign(saved.tracks[KICK], { swing: bad.swing, length: bad.length })
      saved.seed = bad.seed
      const loaded = validateGroove(saved)!
      const step = loaded.parts[0].steps[KICK][0]!
      const track = loaded.tracks[KICK]
      expect(step.probability === undefined || (Number.isInteger(step.probability) && step.probability >= 0 && step.probability < 100)).toBe(true)
      expect(step.ratchet === undefined || (Number.isInteger(step.ratchet) && step.ratchet >= 2 && step.ratchet <= 4)).toBe(true)
      expect(track.swing === undefined || (Number.isInteger(track.swing) && track.swing > 50 && track.swing <= 75)).toBe(true)
      expect(track.length === undefined || (Number.isInteger(track.length) && track.length >= 1 && track.length < 64)).toBe(true)
      expect(Number.isInteger(loaded.seed) && loaded.seed >= 0 && loaded.seed < 2 ** 32).toBe(true)
      expect(() => grooveEvents(loaded, 0, 64, 'song')).not.toThrow()
    }
    // A few exact landings.
    const saved = JSON.parse(JSON.stringify(toggleHit(groove, KICK, 0)))
    saved.parts[0].steps[KICK][0] = { notes: [], velocity: 0.8, gate: 1, probability: -5, ratchet: 2.5 }
    Object.assign(saved.tracks[KICK], { swing: 80, length: 1.5 })
    const loaded = validateGroove(saved)!
    expect(loaded.parts[0].steps[KICK][0]).toMatchObject({ probability: 0, ratchet: 3 })
    expect(loaded.tracks[KICK]).toMatchObject({ swing: 75, length: 2 })
  })

  it('does not tie a ratcheted step to the same note after it', () => {
    let groove = setStepNotes(setStepNotes(fresh(), SYNTH, 0, [60]), SYNTH, 1, [60])
    groove = setStepOptions(groove, SYNTH, 0, { ratchet: 3 })
    expect(sharedNotes(stepsOf(groove, SYNTH), 1)).toEqual([])
    expect(grooveEvents(groove, 0, 2, 'part').map((e) => e.step)).toEqual([0, 0, 0, 1])
  })

  it('never ties a length-3 track across its wrap', () => {
    let groove = fresh()
    for (const step of [0, 1, 2]) groove = setStepNotes(groove, SYNTH, step, [60])
    groove = setTrackLength(groove, SYNTH, 3)
    expect(grooveEvents(groove, 0, 16, 'part').map((e) => [e.step, e.gate])).toEqual([[0, 3], [3, 3], [6, 3], [9, 3], [12, 3], [15, 3]])
  })

  it('gives the same Song mode events in one-step windows as in one call, with parts of different lengths', () => {
    let groove = toggleHit(setStepNotes(fresh(), SYNTH, 5, [60], 0.8, 3), KICK, 0)
    groove = setTrackSwing(setStepOptions(groove, KICK, 0, { probability: 50, ratchet: 2 }), KICK, 66)
    groove = setTrackLength(groove, KICK, 5)
    groove = setPartLength(addPart(groove, 0), 32)
    groove = setStepNotes(groove, SYNTH, 30, [62], 0.6, 4)
    groove = addSlot(groove, 0)
    const timed = (from: number, to: number) => grooveEvents(groove, from, to, 'song').map((e) => `${e.at} ${e.step} ${e.track.id} ${e.part} ${e.notes.join('+')} ${e.velocity} ${e.gate}`)
    const whole = timed(0, 160)
    const windows = Array.from({ length: 160 }, (_, s) => timed(s, s + 1)).flat()
    expect(windows).toEqual(whole)
    expect(whole.length).toBeGreaterThan(10)
  })
})

describe('notes recorded live', () => {
  it('skips every event of a step already sounding, ratchet hits and chord notes of other lengths included', () => {
    let groove = setStepOptions(setStepNotes(fresh(), SYNTH, 2, [60]), SYNTH, 2, { ratchet: 3 })
    groove = setStepNotes(setStepNotes(groove, SYNTH, 4, [60, 64]), SYNTH, 5, [64])
    groove = toggleHit(groove, KICK, 2)
    const recorded = new Set(['synth1:2', 'synth1:4'])
    const played = withoutRecorded(grooveEvents(groove, 0, 8, 'part'), recorded)
    expect(played.map((e) => [e.step, e.track.id, e.notes])).toEqual([[2, 'drum1', [0]]])
    // Used once: the next pass plays them again.
    expect(recorded.size).toBe(0)
    expect(withoutRecorded(grooveEvents(groove, 16, 24, 'part'), recorded)).toHaveLength(6)
  })
})
