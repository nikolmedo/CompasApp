import { describe, expect, it } from 'vitest'
import {
  chordFor, chordPad, CHORD_TYPES, FOLLOW_OFF, followNote, followStep, inScale, isKeyMap, mapKey, SCALE_IDS, SCALES, scaleDegreeOffset, snapToScale, spreadNote,
  type ChordType, type FollowState, type ScaleId,
} from './theory'

// Interval sets of the scales added after the first 19, from the open OPEN MPK4 firmware notes.
const NEW_SCALES: Record<string, number[]> = {
  'Maj Bl': [0, 2, 3, 4, 7, 9],
  Afro: [0, 2, 4, 7, 10],
  Japan: [0, 1, 5, 7, 8],
  Hiraj: [0, 2, 3, 7, 8],
  Kumoi: [0, 2, 3, 7, 9],
  Pelog: [0, 1, 3, 7, 8],
  Slend: [0, 2, 5, 7, 9],
  Egypt: [0, 2, 5, 7, 10],
  Hijaz: [0, 1, 4, 5, 7, 8, 10],
  Bhrav: [0, 1, 4, 5, 7, 8, 11],
  Neapl: [0, 1, 3, 5, 7, 8, 11],
  'Lyd D': [0, 2, 4, 6, 7, 9, 10],
}

describe('scales', () => {
  it('keeps the first 19 scales in their order and adds the new ones after them', () => {
    expect(SCALE_IDS.slice(0, 19)).toEqual([
      'Chrom', 'Maj', 'Melod', 'Harm', 'Maj P', 'Min P', 'Dor', 'Phryg', 'Lydia', 'Mixo', 'Aeol', 'Locr', 'Blues', 'Flmnc', 'Roma', 'Hngar',
      'Persn', 'Bebop', 'Whole',
    ])
    expect(SCALE_IDS.slice(19)).toEqual(Object.keys(NEW_SCALES))
  })

  it.each(Object.entries(NEW_SCALES))('%s has its interval set, ASCII label up to 6 characters', (id, intervals) => {
    expect([...SCALES[id as ScaleId]]).toEqual(intervals)
    expect(id).toMatch(/^[\x20-\x7e]{1,6}$/)
  })

  it('snaps to a new scale: C# in Hijaz is already in it, D# moves up to E (ties resolve upward)', () => {
    expect(snapToScale(61, 0, 'Hijaz')).toBe(61)
    expect(snapToScale(63, 0, 'Hijaz')).toBe(64)
    expect(snapToScale(63, 0, 'Hijaz', 'Igno')).toBeNull()
    expect(snapToScale(61, 0, 'Pelog')).toBe(61)
    expect(snapToScale(62, 0, 'Pelog')).toBe(63)
  })
})

describe('chord qualities', () => {
  const chord = (type: ChordType, root = 60, scale: ScaleId = 'Maj', key = 0) => chordFor(root, { type, key, scale, inversion: 0 })

  it('keeps the first six chord types in order and appends the new ones', () => {
    expect(CHORD_TYPES.slice(0, 6)).toEqual(['1-3-5', '+7', '+7+9', 'Maj7', 'Min7', 'Dom7'])
    expect(CHORD_TYPES.slice(6)).toEqual(['Sus2', 'Sus4', 'Add9', '6th', '11th', 'Power', 'Quartal'])
  })

  it('spells each new quality as scale-degree stacks on C major', () => {
    expect(chord('Sus2')).toEqual([60, 62, 67])
    expect(chord('Sus4')).toEqual([60, 65, 67])
    expect(chord('Add9')).toEqual([60, 64, 67, 74])
    expect(chord('6th')).toEqual([60, 64, 67, 69])
    expect(chord('11th')).toEqual([60, 64, 67, 71, 74, 77])
    expect(chord('Quartal')).toEqual([60, 65, 71])
    expect(chord('Power')).toEqual([60, 67, 72])
  })

  it('follows the scale: a minor key gives the sixth of the minor scale, Power ignores the scale', () => {
    expect(chord('6th', 57, 'Aeol', 9)).toEqual([57, 60, 64, 65])
    expect(chord('Power', 61, 'Aeol', 9)).toEqual([61, 68, 73])
  })

  it('stacks on a pentatonic scale by mapping the seven steps onto its five degrees', () => {
    // A minor pentatonic degrees 0 3 5 7 10: step k of seven becomes degree (k * 5 + 3) / 7 rounded down.
    expect(chord('Sus2', 57, 'Min P', 9)).toEqual([57, 60, 64])
    expect(chord('Quartal', 57, 'Min P', 9)).toEqual([57, 62, 67])
  })

  it('plays the root alone when the key is outside the scale, as before', () => {
    expect(chord('Sus2', 61)).toEqual([61])
  })

  it('leaves the first six types exactly as they were', () => {
    expect(chord('1-3-5')).toEqual([60, 64, 67])
    expect(chord('+7')).toEqual([60, 64, 67, 71])
    expect(chord('+7+9')).toEqual([60, 64, 67, 71, 74])
    expect(chord('Maj7')).toEqual([60, 64, 67, 71])
    expect(chord('Min7')).toEqual([60, 63, 67, 70])
    expect(chord('Dom7')).toEqual([60, 64, 67, 70])
    expect(chord('1-3-5', 62, 'Maj P')).toEqual([62, 67, 72])
    expect(chord('+7+9', 57, 'Min P', 9)).toEqual([57, 62, 67, 72, 76])
    expect(chordFor(64, { type: '+7', key: 0, scale: 'Bebop', inversion: 1 })).toEqual([67, 70, 72, 76])
  })
})

describe('chord pads', () => {
  it('give degrees I to VII on pads 1-7 and the tonic an octave up on pad 8, for the new seven-note scales too', () => {
    const roots = Array.from({ length: 8 }, (_, pad) => chordPad(pad, 0, 'Hijaz').notes[0])
    expect(roots).toEqual([48, 49, 52, 53, 55, 56, 58, 60])
  })

  it('take the parent major or minor scale for a pentatonic one (Slendro has no major third, so natural minor)', () => {
    const roots = Array.from({ length: 8 }, (_, pad) => chordPad(pad, 9, 'Slend').notes[0])
    expect(roots).toEqual(Array.from({ length: 8 }, (_, pad) => chordPad(pad, 9, 'Aeol').notes[0]))
  })
})

describe('key map', () => {
  const white = (note: number, key: number, scale: ScaleId) => mapKey(note, key, scale, 'white')

  it('snap is snapToScale', () => {
    expect(mapKey(61, 0, 'Maj', 'snap')).toBe(snapToScale(61, 0, 'Maj'))
    expect(mapKey(61, 0, 'Maj', 'snap', 'Igno')).toBeNull()
  })

  it('white keys over C major are the identity, and black keys are silent', () => {
    for (const note of [48, 60, 62, 64, 65, 67, 69, 71, 72, 84]) expect(white(note, 0, 'Maj')).toBe(note)
    for (const note of [61, 63, 66, 68, 70]) expect(white(note, 0, 'Maj')).toBeNull()
  })

  it('white keys over D dorian: C4 plays D4, D4 plays E4, and the keyboard keeps climbing', () => {
    expect(white(60, 2, 'Dor')).toBe(62)
    expect(white(62, 2, 'Dor')).toBe(64)
    expect(white(64, 2, 'Dor')).toBe(65)
    expect(white(71, 2, 'Dor')).toBe(72)
    expect(white(72, 2, 'Dor')).toBe(74)
    expect(white(59, 2, 'Dor')).toBe(60)
  })

  it('white keys over a five-note scale wrap after five keys and stay near the keyboard', () => {
    expect([60, 62, 64, 65, 67, 69].map((n) => white(n, 0, 'Maj P'))).toEqual([60, 62, 64, 67, 69, 72])
  })

  it('chromatic passes the note through whatever the scale', () => {
    expect(mapKey(61, 0, 'Maj', 'chromatic')).toBe(61)
    expect(mapKey(70, 5, 'Hijaz', 'chromatic', 'Igno')).toBe(70)
  })
})

describe('key map follow', () => {
  /** Plays a phrase of key indexes (0..24, 12 = the middle key) from a fresh phrase: the notes and the degrees. */
  const play = (keys: number[], key: number, scale: ScaleId, octave = 0) => {
    let state: FollowState = FOLLOW_OFF
    const degrees: number[] = []
    for (const index of keys) {
      state = followStep(state, index, octave, scale)
      degrees.push(state.deg)
    }
    return { notes: degrees.map((deg) => followNote(deg, key, scale)), degrees }
  }
  const stable = (deg: number, scale: ScaleId) => [0, 3, 4, 7].includes(((scaleDegreeOffset(scale, deg) % 12) + 12) % 12)
  const PHRASE = [12, 14, 16, 14, 21, 23, 19, 12, 12, 7, 5, 9, 24, 0, 13, 15]

  it('is a key map that loads from a save', () => {
    expect(isKeyMap('follow')).toBe(true)
  })

  it('starts a phrase on the spread note of its first key, and the same phrase always plays the same notes', () => {
    for (const scale of SCALE_IDS) for (let key = 0; key < 12; key++) for (const octave of [-1, 0, 1]) {
      const first = play(PHRASE, key, scale, octave)
      const again = play(PHRASE, key, scale, octave)
      expect(first.notes[0]).toBe(spreadNote(PHRASE[0], octave, key, scale))
      expect(again.notes).toEqual(first.notes)
      for (const note of first.notes) expect(inScale(note, key, scale)).toBe(true)
      for (let i = 1; i < PHRASE.length; i++) {
        const moved = first.degrees[i] - first.degrees[i - 1]
        if (PHRASE[i] === PHRASE[i - 1]) expect(moved).toBe(0)
        else expect(moved).not.toBe(0)
      }
    }
  })

  it('spread notes anchor the root nearest C4: up to F# above, from G below', () => {
    expect(spreadNote(12, 0, 0, 'Maj')).toBe(60)
    expect(spreadNote(12, 0, 6, 'Maj')).toBe(66)
    expect(spreadNote(12, 0, 7, 'Maj')).toBe(55)
    expect(spreadNote(13, 0, 0, 'Maj')).toBe(62)
    expect(spreadNote(12, -1, 0, 'Maj')).toBe(48)
    expect(spreadNote(0, 0, 0, 'Maj')).toBe(40)
  })

  it('small moves are one scale step each, the way the hand went', () => {
    expect(play([12, 13, 15, 14], 0, 'Maj').notes).toEqual([60, 62, 64, 62])
    expect(play([12, 14], 0, 'Maj', -1).notes).toEqual([48, 50])
  })

  it('after a leap, going on the same way is only one step more', () => {
    const { notes, degrees } = play([12, 3, 1], 0, 'Maj')
    expect(notes).toEqual([60, 52, 50])
    expect(degrees[2]).toBe(degrees[1] - 1)
  })

  it('a leap lands on the root, third or fifth', () => {
    expect(play([12, 18], 0, 'Maj').notes).toEqual([60, 67])
    expect(play([12, 19], 0, 'Maj P').notes).toEqual([60, 67])
    expect(play([0, 24], 0, 'Maj').notes).toEqual([40, 52])
    for (const scale of ['Maj', 'Aeol', 'Dor', 'Maj P', 'Min P', 'Blues'] as ScaleId[]) {
      const { degrees } = play([12, 19], 0, scale)
      expect(degrees[1]).toBeGreaterThan(degrees[0] + 2)
      expect(stable(degrees[1], scale)).toBe(true)
    }
  })

  it('wild hands jumping between the end keys stay in the register', () => {
    let state: FollowState = FOLLOW_OFF
    for (let i = 0; i < 24; i++) {
      state = followStep(state, i % 2 ? 24 : 0, 0, 'Maj')
      expect(Math.abs(state.deg)).toBeLessThanOrEqual(12)
    }
  })
})
