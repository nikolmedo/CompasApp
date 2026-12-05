import { describe, expect, it } from 'vitest'
import { addGrooveTrack, grooveEvents, grooveSolo, patchTrack, MAX_GROOVE_TRACKS, newGroove, removeGrooveTrack, setStepNotes, toggleHit, addPart, setPartKnobs, validateGroove } from './groove'
import { addLayer, MAX_LOOP_TRACKS, removeLayer, validateSong, type Track } from './loop'

const track = (id: string, kind: Track['kind'], sound = kind === 'drums' ? '808' : 'epiano'): Track => ({ id, kind, sound, volume: 0.8, muted: false, notes: [] })
const four = (): Track[] => [track('drums', 'drums'), track('keys1', 'keys'), track('keys2', 'keys'), track('keys3', 'keys')]

describe('adding and removing loop layers', () => {
  it('adds a keys layer with the next free id, empty, after the others', () => {
    const tracks = addLayer(four(), 'keys', 'pad')
    expect(tracks.map((t) => t.id)).toEqual(['drums', 'keys1', 'keys2', 'keys3', 'keys4'])
    expect(tracks[4]).toMatchObject({ kind: 'keys', sound: 'pad', notes: [], muted: false })
  })

  it('adds a pad layer after the other pad layers, with its own kit and an id that is not taken', () => {
    const tracks = addLayer(four(), 'drums', 'trap')
    expect(tracks[1]).toMatchObject({ id: 'drums2', kind: 'drums', sound: 'trap', notes: [] })
    expect(addLayer(tracks, 'drums', '808').map((t) => t.id)).toEqual(['drums', 'drums2', 'drums3', 'keys1', 'keys2', 'keys3'])
  })

  it('reuses a freed id', () => {
    const tracks = removeLayer(addLayer(four(), 'keys', 'pad'), 'keys2')
    expect(addLayer(tracks, 'keys', 'pad').map((t) => t.id)).toEqual(['drums', 'keys1', 'keys3', 'keys4', 'keys2'])
  })

  it(`stops at ${MAX_LOOP_TRACKS} layers`, () => {
    let tracks = four()
    for (let i = 0; i < 10; i++) tracks = addLayer(tracks, 'keys', 'pad')
    expect(tracks).toHaveLength(MAX_LOOP_TRACKS)
    expect(addLayer(tracks, 'drums', '808')).toBe(tracks)
  })

  it('removes a layer, but never the last pad layer or the last keys layer', () => {
    expect(removeLayer(four(), 'keys2').map((t) => t.id)).toEqual(['drums', 'keys1', 'keys3'])
    expect(removeLayer(four(), 'drums')).toEqual(four())
    const withPads = addLayer(four(), 'drums', 'trap')
    expect(removeLayer(withPads, 'drums').map((t) => t.id)).toEqual(['drums2', 'keys1', 'keys2', 'keys3'])
    const oneKeys = [track('drums', 'drums'), track('keys1', 'keys')]
    expect(removeLayer(oneKeys, 'keys1')).toBe(oneKeys)
    expect(removeLayer(oneKeys, 'nope')).toBe(oneKeys)
  })

  it('opens a song with more layers, a pad layer that is not first, and keeps them in order', () => {
    const tracks = addLayer(addLayer(four(), 'drums', 'trap'), 'keys', 'pad')
    const reordered = [tracks[2], tracks[1], ...tracks.filter((_, i) => i !== 1 && i !== 2)]
    const song = validateSong({ format: 'compas-song', version: 2, tracks: reordered, bpm: 100, bars: 2 })
    expect(song?.tracks?.map((t) => t.id)).toEqual(['keys1', 'drums2', 'drums', 'keys2', 'keys3', 'keys4'])
  })

  it('refuses a song whose layers share an id or are too many', () => {
    expect(validateSong({ format: 'compas-song', tracks: [...four(), track('keys1', 'keys')], bars: 2 })?.tracks).toBeUndefined()
    const many = [track('drums', 'drums'), ...Array.from({ length: MAX_LOOP_TRACKS }, (_, i) => track(`keys${i + 1}`, 'keys'))]
    expect(validateSong({ format: 'compas-song', tracks: many, bars: 2 })?.tracks).toBeUndefined()
  })
})

describe('adding and removing Groove tracks', () => {
  const knobs = [0.5, 0, 0, 0.3, 0.2, 0, 0.8]

  it('adds a synth track to every part, with empty steps and the given knobs in each part', () => {
    const groove = addPart(newGroove(['epiano', 'subbass']), 0)
    const added = addGrooveTrack(groove, { kind: 'synth', sound: 'pad' }, knobs)
    const index = added.tracks.length - 1
    expect(added.tracks[index]).toEqual({ id: 'synth3', kind: 'synth', pad: 0, sound: 'pad', muted: false })
    for (const part of added.parts) {
      expect(part.steps).toHaveLength(added.tracks.length)
      expect(part.knobs).toHaveLength(added.tracks.length)
      expect(part.steps[index].every((step) => step === null)).toBe(true)
      expect(part.knobs[index]).toEqual(knobs)
    }
  })

  it('adds a drum track after the other drum tracks, on the first pad no drum track plays yet', () => {
    let groove = newGroove(['epiano'])
    groove = setStepNotes(groove, 4, 0, [60])
    const added = addGrooveTrack(groove, { kind: 'drums' }, knobs)
    expect(added.tracks[4]).toEqual({ id: 'drum5', kind: 'drums', pad: 3, sound: '', muted: false })
    expect(added.tracks[5].id).toBe('synth1')
    expect(added.parts[0].steps[5][0]?.notes).toEqual([60])
    expect(added.parts[0].steps[4].every((step) => step === null)).toBe(true)
    expect(added.parts[0].knobs[4]).toEqual(knobs)
    expect(addGrooveTrack(added, { kind: 'drums', pad: 9 }, knobs).tracks[5].pad).toBe(9)
  })

  it(`stops at ${MAX_GROOVE_TRACKS} tracks`, () => {
    let groove = newGroove(['epiano'])
    for (let i = 0; i < 20; i++) groove = addGrooveTrack(groove, { kind: 'synth', sound: 'pad' }, knobs)
    expect(groove.tracks).toHaveLength(MAX_GROOVE_TRACKS)
  })

  it('removes a track from every part, keeping the other rows and knobs with their tracks', () => {
    let groove = addPart(newGroove(['epiano', 'subbass']), 0)
    groove = setStepNotes(groove, 5, 2, [40], 0.8, 1, 0)
    groove = setPartKnobs(groove, 5, knobs, 0)
    groove = toggleHit({ ...groove, part: 1 }, 0, 3)
    const removed = removeGrooveTrack(groove, 4)
    expect(removed.tracks.map((t) => t.id)).toEqual(['drum1', 'drum2', 'drum3', 'drum4', 'synth2'])
    expect(removed.parts[0].steps[4][2]?.notes).toEqual([40])
    expect(removed.parts[0].knobs[4]).toEqual(knobs)
    expect(removed.parts[1].steps[0][3]).not.toBeNull()
    for (const part of removed.parts) expect([part.steps.length, part.knobs.length]).toEqual([5, 5])
  })

  it('keeps at least one drum track and one synth track', () => {
    const groove = newGroove(['epiano'])
    expect(removeGrooveTrack(groove, 4)).toBe(groove)
    let drums = groove
    for (let i = 0; i < 3; i++) drums = removeGrooveTrack(drums, 0)
    expect(drums.tracks.map((t) => t.kind)).toEqual(['drums', 'synth'])
    expect(removeGrooveTrack(drums, 0)).toBe(drums)
  })

  it('opens a song with added tracks, and refuses one whose tracks share an id', () => {
    const groove = addGrooveTrack(addGrooveTrack(newGroove(['epiano']), { kind: 'synth', sound: 'pad' }, knobs), { kind: 'drums' }, knobs)
    expect(validateGroove(JSON.parse(JSON.stringify(groove)))).toEqual(groove)
    expect(validateGroove({ ...groove, tracks: [...groove.tracks, groove.tracks[0]] })).toBeNull()
  })
})

describe('soloing a Groove track', () => {
  const groove = () => {
    let g = newGroove(['epiano', 'subbass'])
    g = toggleHit(g, 0, 0)
    g = toggleHit(g, 1, 0)
    g = setStepNotes(g, 4, 0, [60])
    return setStepNotes(g, 5, 0, [36])
  }
  const playing = (g: ReturnType<typeof groove>, solo?: string | null) => grooveEvents(g, 0, 1, 'part', solo).map((e) => e.track.id)

  it('plays only the soloed track, even when it is muted, and every unmuted track without a solo', () => {
    const g = patchTrack(groove(), 1, { muted: true })
    expect(playing(g)).toEqual(['drum1', 'synth1', 'synth2'])
    expect(playing(g, 'synth1')).toEqual(['synth1'])
    expect(playing(g, 'drum2')).toEqual(['drum2'])
  })

  it('ignores a solo on a track the song no longer has', () => {
    expect(playing(groove(), 'synth9')).toEqual(['drum1', 'drum2', 'synth1', 'synth2'])
    expect(grooveSolo(groove(), 'synth9')).toBeNull()
    expect(grooveSolo(groove(), 'synth2')).toBe('synth2')
  })
})
