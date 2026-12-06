import { afterEach, describe, expect, it, vi } from 'vitest'
import { recommendedKnobs } from '../audio/sounds'

// Sound is not what these tests check, and Web Audio does not exist here: every engine call does nothing.
vi.mock('../audio/engine', () => ({
  Engine: class {
    constructor() {
      return new Proxy({}, { get: () => () => undefined })
    }
  },
  encodeWav: () => new Uint8Array(),
}))

/** A fresh store and performer on an empty save, as the app starts. */
async function start(save?: object) {
  vi.resetModules()
  const items = new Map<string, string>(save ? [['compas.v1', JSON.stringify(save)]] : [])
  vi.stubGlobal('localStorage', { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value), removeItem: (key: string) => void items.delete(key) })
  const page = { addEventListener: () => undefined, visibilityState: 'visible', querySelectorAll: () => [] }
  vi.stubGlobal('window', page)
  vi.stubGlobal('document', page)
  vi.stubGlobal('AudioContext', class { currentTime = 0; state = 'running' })
  const store = await import('./store')
  const performer = await import('./performer')
  return { store, performer }
}

afterEach(() => vi.unstubAllGlobals())

const ids = (store: Awaited<ReturnType<typeof start>>['store']) => store.get().tracks.map((track) => track.id)

describe('loop layers', () => {
  it('adds a keys layer, arms it, and gives it its sound’s recommended knobs', async () => {
    const { store, performer } = await start()
    performer.addLoopLayer('keys')
    const added = store.get().tracks.at(-1)!
    expect(added).toMatchObject({ id: 'keys4', kind: 'keys', notes: [] })
    expect(store.get().armed).toBe('keys4')
    expect(added.knobs?.slice(0, 6)).toEqual(recommendedKnobs(added.sound))
  })

  it('adds a pad layer that the pads then play and record on', async () => {
    const { store, performer } = await start()
    performer.addLoopLayer('drums')
    expect(ids(store)).toEqual(['drums', 'drums2', 'keys1', 'keys2', 'keys3'])
    expect(store.drumTrack(store.get()).id).toBe('drums2')
    performer.armPads('drums')
    expect(store.drumTrack(store.get()).id).toBe('drums')
  })

  it('arms the pad layer whose kit was chosen', async () => {
    const { store, performer } = await start()
    performer.addLoopLayer('drums')
    performer.armPads('drums')
    performer.selectSound('drums2', 'trap')
    expect(store.drumTrack(store.get())).toMatchObject({ id: 'drums2', sound: 'trap' })
    expect(store.get().armed).toBe('keys1')
  })

  it('undoes adding a layer and removing one with notes', async () => {
    const { store, performer } = await start()
    performer.addLoopLayer('drums')
    performer.undo()
    expect(ids(store)).toEqual(['drums', 'keys1', 'keys2', 'keys3'])
    store.updateTrack('keys2', { notes: [{ start: 0, duration: 1, note: 60, velocity: 0.8 }] })
    store.set({ armed: 'keys2', soloTrackId: 'keys2' })
    performer.removeLoopLayer('keys2')
    expect(ids(store)).toEqual(['drums', 'keys1', 'keys3'])
    expect(store.get().armed).toBe('keys1')
    expect(store.get().soloTrackId).toBeNull()
    performer.undo()
    expect(ids(store)).toEqual(['drums', 'keys1', 'keys2', 'keys3'])
    expect(store.get().tracks[2].notes).toHaveLength(1)
    performer.redo()
    expect(ids(store)).toEqual(['drums', 'keys1', 'keys3'])
  })

  it('opens a saved session with added layers and the armed pad layer it had', async () => {
    const first = await start()
    first.performer.addLoopLayer('drums')
    first.performer.addLoopLayer('keys')
    first.store.updateTrack('drums2', { notes: [{ start: 1, duration: 0.25, note: 3, velocity: 0.9 }] })
    const saved = { tracks: first.store.get().tracks, armed: 'keys4', armedPads: 'drums2' }
    const { store } = await start(saved)
    expect(ids(store)).toEqual(['drums', 'drums2', 'keys1', 'keys2', 'keys3', 'keys4'])
    expect(store.drumTrack(store.get()).notes).toHaveLength(1)
    expect(store.get().armed).toBe('keys4')
  })

  it('never removes the last pad layer', async () => {
    const { store, performer } = await start()
    performer.removeLoopLayer('drums')
    expect(ids(store)).toEqual(['drums', 'keys1', 'keys2', 'keys3'])
  })

  it('loads a starter loop onto the first pads and three keys layers and empties the added ones', async () => {
    const { store, performer } = await start()
    performer.addLoopLayer('drums')
    performer.addLoopLayer('keys')
    store.updateTrack('keys4', { notes: [{ start: 0, duration: 1, note: 60, velocity: 0.8 }] })
    const sounds = store.get().tracks.map((track) => track.sound)
    performer.loadPreset('pop')
    performer.stop()
    const tracks = store.get().tracks
    expect(tracks.map((track) => track.id)).toEqual(['drums', 'drums2', 'keys1', 'keys2', 'keys3', 'keys4'])
    expect(tracks.every((track) => typeof track.sound === 'string' && track.sound)).toBe(true)
    const added = [1, 5]
    expect(added.map((i) => tracks[i].sound)).toEqual(added.map((i) => sounds[i]))
    expect(added.every((i) => tracks[i].notes.length === 0)).toBe(true)
    expect(tracks[0].notes.length).toBeGreaterThan(0)
  })

  it('starts fresh on the four default layers, one undo away from the added ones', async () => {
    const { store, performer } = await start()
    performer.addLoopLayer('keys')
    store.updateTrack('keys4', { notes: [{ start: 0, duration: 1, note: 60, velocity: 0.8 }] })
    performer.startFresh()
    expect(ids(store)).toEqual(['drums', 'keys1', 'keys2', 'keys3'])
    performer.undo()
    expect(ids(store)).toEqual(['drums', 'keys1', 'keys2', 'keys3', 'keys4'])
  })
})

describe('Groove tracks', () => {
  it('adds a synth track and a drum track, selects each, and undoes', async () => {
    const { store, performer } = await start()
    const before = store.get().groove.tracks.length
    performer.addGrooveTrackOf('synth')
    expect(store.get().groove.tracks).toHaveLength(before + 1)
    expect(store.get().grooveTrack).toBe(before)
    performer.addGrooveTrackOf('drums')
    expect(store.get().grooveTrack).toBe(4)
    const drum = store.get().groove.tracks[4]
    expect(drum).toMatchObject({ kind: 'drums', pad: 3 })
    expect(store.grooveKnobs(store.get().groove, drum)).toEqual(store.grooveDrumKnobs(store.get().groove.kit))
    performer.undo()
    performer.undo()
    expect(store.get().groove.tracks).toHaveLength(before)
  })

  it('removes a track and keeps the selection on a track that exists', async () => {
    const { store, performer } = await start()
    const last = store.get().groove.tracks.length - 1
    performer.selectGrooveTrack(last)
    performer.removeGrooveTrackAt(last)
    expect(store.get().groove.tracks).toHaveLength(last)
    expect(store.get().grooveTrack).toBe(last - 1)
    performer.selectGrooveTrack(5)
    performer.removeGrooveTrackAt(0)
    expect(store.get().grooveTrack).toBe(4)
  })
})

describe('Groove solo', () => {
  it('toggles a solo, keeps it across a restart, and drops it when its track is removed or a song opens', async () => {
    const first = await start()
    first.performer.toggleGrooveSolo(4)
    expect(first.store.get().grooveSoloId).toBe('synth1')
    first.performer.toggleGrooveSolo(4)
    expect(first.store.get().grooveSoloId).toBeNull()
    first.performer.toggleGrooveSolo(5)
    const { store, performer } = await start({ grooveSoloId: 'synth2' })
    expect(store.get().grooveSoloId).toBe('synth2')
    performer.removeGrooveTrackAt(5)
    expect(store.get().grooveSoloId).toBeNull()
    performer.addGrooveTrackOf('synth')
    expect(store.get().groove.tracks.at(-1)?.id).toBe('synth2')
    expect(store.get().grooveSoloId).toBeNull()
    performer.toggleGrooveSolo(0)
    const song = { format: 'compas-song', version: 2, kind: 'groove', tracks: store.get().tracks, bars: 2, groove: store.get().groove }
    expect(await performer.openSong({ text: async () => JSON.stringify(song) } as File)).toBe(true)
    expect(store.get().grooveSoloId).toBeNull()
  })
})
