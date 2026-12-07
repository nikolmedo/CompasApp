import { describe, expect, it } from 'vitest'
import {
  AUTOMATION_GRID, automatedKnobs, automatedKnobsOf, automationPosition, automationSamples, clearAutomation, laneValue, MAX_LANE_POINTS, MAX_SONG_POINTS, thinAutomation, thinLane, validAutomation, writeAutomation,
  type AutomationLane,
} from './automation'
import { addPart, addSlot, newGroove, removeGrooveTrack, setPartLength, setTrackLength, validateGroove, type Groove } from './groove'

const VOLUME = 6
const REVERB = 4
const TONE = 0
const SYNTH = 4
const base = [0.5, 0, 0, 0.5, 0.2, 0, 0.8]
const song = () => newGroove(['epiano', 'subbass', 'pluck'])
const laneOf = (groove: Groove, index: number, knob: number, part = groove.part) => groove.parts[part].automation?.[groove.tracks[index].id]?.[knob]
/** Writes points one after another as separate gestures. */
const written = (groove: Groove, index: number, knob: number, points: [number, number][], part = groove.part) =>
  points.reduce((next, [at, value]) => writeAutomation(next, index, knob, part, null, at, value), groove)

describe('laneValue', () => {
  const lane: AutomationLane = [[2, 0.2], [6, 0.6]]
  it('holds the first value before the first point and the last after the last', () => {
    expect(laneValue(lane, 0)).toBe(0.2)
    expect(laneValue(lane, 10)).toBe(0.6)
  })
  it('moves in a straight line between points', () => {
    expect(laneValue(lane, 4)).toBeCloseTo(0.4)
    expect(laneValue(lane, 3)).toBeCloseTo(0.3)
  })
  it('has no value without points', () => {
    expect(laneValue([], 3)).toBeNull()
    expect(laneValue(undefined, 3)).toBeNull()
  })
})

describe('writeAutomation', () => {
  it('quantizes to a quarter of a sixteenth, keeps the lane sorted and clamps the value', () => {
    const groove = written(song(), SYNTH, VOLUME, [[5.3, 0.5], [1.12, 2], [3, -1]])
    expect(laneOf(groove, SYNTH, VOLUME)).toEqual([[1, 1], [3, 0], [5.25, 0.5]])
    expect(AUTOMATION_GRID).toBe(4)
  })

  it('keeps a turn at the very end of the part on its last grid point, where it still plays', () => {
    const groove = written(song(), SYNTH, VOLUME, [[15.9, 0.7]])
    expect(laneOf(groove, SYNTH, VOLUME)).toEqual([[15.75, 0.7]])
    expect(laneOf(written(setPartLength(song(), 64), SYNTH, VOLUME, [[63.99, 0.7]]), SYNTH, VOLUME)).toEqual([[63.75, 0.7]])
  })

  it('replaces the point already on the same grid point', () => {
    const groove = written(song(), SYNTH, VOLUME, [[2, 0.1], [2.05, 0.9]])
    expect(laneOf(groove, SYNTH, VOLUME)).toEqual([[2, 0.9]])
  })

  it('erases the points a turn passes over, between the last write and this one', () => {
    let groove = written(song(), SYNTH, VOLUME, [[1, 0.1], [2, 0.2], [3, 0.3], [6, 0.6]])
    groove = writeAutomation(groove, SYNTH, VOLUME, groove.part, 1, 4, 0.9)
    expect(laneOf(groove, SYNTH, VOLUME)).toEqual([[1, 0.1], [4, 0.9], [6, 0.6]])
  })

  it('starts a new segment when the turn wrapped round the part', () => {
    let groove = written(song(), SYNTH, VOLUME, [[2, 0.2], [14, 0.7]])
    groove = writeAutomation(groove, SYNTH, VOLUME, groove.part, 15, 1, 0.3)
    expect(laneOf(groove, SYNTH, VOLUME)).toEqual([[1, 0.3], [2, 0.2], [14, 0.7]])
  })

  it('writes only the part given and only that track and knob', () => {
    let groove = addPart(song(), 0)
    groove = writeAutomation(groove, SYNTH, VOLUME, 0, null, 3, 0.4)
    expect(groove.parts[0].automation).toEqual({ synth1: { [VOLUME]: [[3, 0.4]] } })
    expect(groove.parts[1].automation).toBeUndefined()
  })

  it('refuses a point over the song’s cap, leaving the song as it was; a lane never outgrows its grid', () => {
    const full: AutomationLane = Array.from({ length: MAX_LANE_POINTS }, (_, i) => [i / AUTOMATION_GRID, 0.5])
    const groove = song()
    groove.parts[0].automation = { synth1: { [VOLUME]: full } }
    // A full lane holds every grid point: a write replaces one and the lane never grows.
    expect(laneOf(writeAutomation(groove, SYNTH, VOLUME, 0, null, 1, 0.1), SYNTH, VOLUME)).toHaveLength(MAX_LANE_POINTS)
    const crowded = song()
    // 16 full lanes on the drum tracks fill the song.
    const lanes = { 0: full, 1: full, 2: full, 3: full }
    crowded.parts[0].automation = Object.fromEntries(crowded.tracks.slice(0, 4).map((track) => [track.id, lanes]))
    expect(MAX_SONG_POINTS).toBe(16 * MAX_LANE_POINTS)
    expect(writeAutomation(crowded, SYNTH, VOLUME, 0, null, 63.75, 0.1)).toBe(crowded)
  })

  it('leaves the song alone for a track, part or knob that does not exist', () => {
    const groove = song()
    expect(writeAutomation(groove, 99, VOLUME, 0, null, 1, 0.5)).toBe(groove)
    expect(writeAutomation(groove, SYNTH, VOLUME, 5, null, 1, 0.5)).toBe(groove)
    expect(writeAutomation(groove, SYNTH, 7, 0, null, 1, 0.5)).toBe(groove)
  })
})

describe('automatedKnobs', () => {
  it('overrides only the knobs with a lane in that part', () => {
    const groove = written(song(), SYNTH, VOLUME, [[0, 0.2], [8, 0.6]])
    expect(automatedKnobs(groove, SYNTH, 0, 4, base)).toEqual([...base.slice(0, VOLUME), expect.closeTo(0.4)])
    expect(automatedKnobs(groove, SYNTH - 1, 0, 4, base)).toEqual(base)
    expect(automatedKnobsOf(groove, SYNTH, 0)).toEqual([VOLUME])
    expect(automatedKnobsOf(groove, SYNTH - 1, 0)).toEqual([])
  })

  it('leaves out points past the end of a shorter part', () => {
    const groove = written(setPartLength(song(), 32), SYNTH, VOLUME, [[8, 0.2], [24, 1]])
    const short = setPartLength(groove, 16)
    expect(automatedKnobs(short, SYNTH, 0, 15, base)[VOLUME]).toBe(0.2)
    expect(automatedKnobs(groove, SYNTH, 0, 16, base)[VOLUME]).toBeCloseTo(0.6)
  })
})

describe('automationSamples', () => {
  /** Part A (16) with a volume ramp on the first synth track, part B (16) with none, played A, B. */
  const twoParts = () => {
    let groove = written(song(), SYNTH, VOLUME, [[0, 0], [4, 1]])
    groove = addPart(groove)
    groove = { ...groove, part: 0 }
    return groove
  }

  it('gives the same samples asked a sixteenth at a time, in random windows, or in one call', () => {
    const groove = written(written(song(), SYNTH, VOLUME, [[1, 0.2], [3, 0.9], [9.5, 0.1]]), SYNTH + 1, REVERB, [[2, 0.5], [6, 0.7]])
    const whole = automationSamples(groove, 0, 48, 'part')
    const bySixteenth = Array.from({ length: 48 }, (_, i) => automationSamples(groove, i, i + 1, 'part')).flat()
    expect(bySixteenth).toEqual(whole)
    const cuts = [0, 0.13, 1.7, 2, 5.31, 9.9, 17.02, 30.5, 48]
    expect(cuts.slice(1).flatMap((to, i) => automationSamples(groove, cuts[i], to, 'part'))).toEqual(whole)
  })

  it('takes every grid point exactly once whatever the windows, a grid point on a window’s edge included', () => {
    const groove = written(song(), SYNTH, VOLUME, Array.from({ length: 64 }, (_, i): [number, number] => [i / 4, (i % 2) / 2]))
    const whole = automationSamples(groove, 0, 64, 'part')
    // 0.07 of a beat: edges such as 28.000000000000004 land just past a grid point.
    const edges = Array.from({ length: Math.ceil(64 / 0.28) + 1 }, (_, i) => Math.min(64, i * 0.07 * 4))
    const windows = edges.slice(1).flatMap((to, i) => automationSamples(groove, edges[i], to, 'part'))
    expect(new Set(windows.map((s) => s.at)).size).toBe(windows.length)
    expect(windows).toEqual(whole)
  })

  it('samples a quarter of a sixteenth apart, only where the value changes, and always at each pass start', () => {
    const groove = written(song(), SYNTH, VOLUME, [[0, 0], [1, 1]])
    const samples = automationSamples(groove, 0, 17, 'part')
    expect(samples.map((s) => [s.at, s.value])).toEqual([[0, 0], [0.25, 0.25], [0.5, 0.5], [0.75, 0.75], [1, 1], [16, 0], [16.25, 0.25], [16.5, 0.5], [16.75, 0.75]])
    expect(samples.every((s) => s.track === SYNTH && s.knob === VOLUME && s.part === 0)).toBe(true)
    expect(samples.map((s) => s.step)).toEqual([0, 0.25, 0.5, 0.75, 1, 0, 0.25, 0.5, 0.75])
  })

  it('samples only the knobs the mix moves; tone and the other shape knobs are read per note', () => {
    const groove = written(song(), SYNTH, TONE, [[0, 0], [1, 1]])
    expect(automationSamples(groove, 0, 16, 'part')).toEqual([])
  })

  it('plays each part’s lanes in Song mode and the edited part’s in Part mode', () => {
    let groove = twoParts()
    groove = written(groove, SYNTH, VOLUME, [[0, 0.3]], 1)
    const songMode = automationSamples(groove, 0, 32, 'song')
    expect(songMode.filter((s) => s.part === 1).map((s) => [s.at, s.value])).toEqual([[16, 0.3]])
    expect(songMode.filter((s) => s.part === 0)).toHaveLength(17)
    const partMode = automationSamples({ ...groove, part: 1 }, 0, 32, 'part')
    expect(partMode.map((s) => [s.at, s.value])).toEqual([[0, 0.3], [16, 0.3]])
  })

  it('leaves out samples just before another part, whose mix already moves in', () => {
    const groove = written(twoParts(), SYNTH, REVERB, [[0, 0], [15.75, 1]])
    const reverb = (samples: ReturnType<typeof automationSamples>) => samples.filter((s) => s.knob === REVERB).map((s) => s.at)
    expect(reverb(automationSamples(groove, 15, 16, 'song', 0.4))).toEqual([15, 15.25, 15.5])
    // The same part again (Part mode, or a repeat) has no mix move to make room for.
    expect(reverb(automationSamples(groove, 15, 16, 'part', 0.4))).toEqual([15, 15.25, 15.5, 15.75])
  })

  it('goes by the part’s timeline, whatever the track’s own length', () => {
    const groove = written(song(), SYNTH, VOLUME, [[0, 0], [12, 1]])
    expect(automationSamples(setTrackLength(groove, SYNTH, 5), 0, 32, 'part')).toEqual(automationSamples(groove, 0, 32, 'part'))
  })

  it('keeps points past the end of a shorter part silent', () => {
    const groove = setPartLength(written(setPartLength(song(), 32), SYNTH, VOLUME, [[4, 0.4], [20, 0.9]]), 16)
    expect(automationSamples(groove, 0, 16, 'part').map((s) => s.value)).toEqual([0.4])
  })

  it('places a fractional position in its part and pass', () => {
    const groove = addSlot(twoParts(), 0)
    expect(automationPosition(groove, 17.5, 'song')).toEqual({ part: 1, step: 1.5, passStart: 16 })
    expect(automationPosition(groove, 33.25, 'song')).toEqual({ part: 0, step: 1.25, passStart: 32 })
    expect(automationPosition(groove, 17.5, 'part')).toEqual({ part: 0, step: 1.5, passStart: 16 })
  })
})

describe('thinLane', () => {
  it('keeps both ends and drops the points on a straight line', () => {
    expect(thinLane([[0, 0], [1, 0.25], [2, 0.5], [3, 0.75], [4, 1]])).toEqual([[0, 0], [4, 1]])
    expect(thinLane([[0, 0], [1, 0.5], [2, 0.5], [3, 0.5]])).toEqual([[0, 0], [1, 0.5], [3, 0.5]])
    expect(thinLane([[2, 0.4]])).toEqual([[2, 0.4]])
  })

  it('thins only the lanes named', () => {
    const ramp: [number, number][] = [[0, 0], [1, 0.5], [2, 1]]
    const groove = written(written(song(), SYNTH, VOLUME, ramp), SYNTH, REVERB, ramp)
    const thinned = thinAutomation(groove, [{ part: 0, track: 'synth1', knob: VOLUME }])
    expect(laneOf(thinned, SYNTH, VOLUME)).toEqual([[0, 0], [2, 1]])
    expect(laneOf(thinned, SYNTH, REVERB)).toEqual(ramp)
  })
})

describe('clearAutomation', () => {
  it('removes one track’s lanes in one part and leaves no empty field behind', () => {
    let groove = addPart(written(song(), SYNTH, VOLUME, [[1, 0.5]]), 0)
    groove = { ...groove, part: 0 }
    const cleared = clearAutomation(groove, SYNTH)
    expect(cleared.parts[0].automation).toBeUndefined()
    expect(laneOf(cleared, SYNTH, VOLUME, 1)).toEqual([[1, 0.5]])
    expect(clearAutomation(cleared, SYNTH)).toBe(cleared)
  })
})

describe('automation in the song', () => {
  it('opens a song saved before automation exactly as before, with no automation field', () => {
    const groove = song()
    const opened = validateGroove(JSON.parse(JSON.stringify(groove)))!
    expect(opened).toEqual(groove)
    expect('automation' in opened.parts[0]).toBe(false)
  })

  it('keeps saved lanes, sorted and in range, and drops unknown tracks, knobs and bad points', () => {
    const saved = JSON.parse(JSON.stringify(song()))
    saved.parts[0].automation = {
      synth1: { 6: [[4, 0.5], [1.1, 2], [70, 0.3], ['x', 1], [2, null], [4, 0.6]], 9: [[1, 1]], 0: [] },
      ghost: { 6: [[1, 1]] },
      drum1: 'nope',
    }
    expect(validateGroove(saved)!.parts[0].automation).toEqual({ synth1: { 6: [[1, 1], [4, 0.6]] } })
    expect(validAutomation({ ghost: { 6: [[1, 1]] } }, song().tracks)).toBeUndefined()
  })

  it('caps a saved lane and the whole song', () => {
    const saved = JSON.parse(JSON.stringify(song()))
    const long = Array.from({ length: 300 }, (_, i) => [i / 4, 0.5])
    saved.parts[0].automation = Object.fromEntries(saved.tracks.map((track: { id: string }) => [track.id, { 0: long, 1: long, 2: long }]))
    const opened = validateGroove(saved)!
    expect(opened.parts[0].automation!.synth1[0]).toHaveLength(MAX_LANE_POINTS)
    const total = Object.values(opened.parts[0].automation!).flatMap((lanes) => Object.values(lanes)).reduce((sum, lane) => sum + lane.length, 0)
    expect(total).toBe(MAX_SONG_POINTS)
  })

  it('drops a removed track’s lanes, so a new track with its id starts without them', () => {
    const groove = written(written(song(), SYNTH, VOLUME, [[1, 0.5]]), SYNTH + 1, VOLUME, [[2, 0.5]])
    const removed = removeGrooveTrack(groove, SYNTH)
    expect(removed.parts[0].automation).toEqual({ synth2: { [VOLUME]: [[2, 0.5]] } })
    expect(removeGrooveTrack(written(song(), SYNTH, VOLUME, [[1, 0.5]]), SYNTH).parts[0].automation).toBeUndefined()
  })

  it('copies the lanes into a copied part, not into an empty one, and the copy is its own', () => {
    const groove = written(song(), SYNTH, VOLUME, [[1, 0.5]])
    const copied = addPart(groove, 0)
    expect(laneOf(copied, SYNTH, VOLUME, 1)).toEqual([[1, 0.5]])
    expect(laneOf(copied, SYNTH, VOLUME, 1)).not.toBe(laneOf(copied, SYNTH, VOLUME, 0))
    expect(addPart(groove).parts[1].automation).toBeUndefined()
  })
})
