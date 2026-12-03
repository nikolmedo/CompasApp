import { afterEach, describe, expect, it, vi } from 'vitest'

const KEY = 'compas.v1'

/** A local storage that lives in a Map, so each test starts the store from the save it gives. */
function memoryStorage(saved?: unknown) {
  const items = new Map<string, string>(saved === undefined ? [] : [[KEY, JSON.stringify(saved)]])
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, String(value)),
    removeItem: (key: string) => void items.delete(key),
  }
}

/** Page events the store listens to, so a test can fire them. */
function fakePage() {
  const handlers = new Map<string, (() => void)[]>()
  const on = (type: string, handler: () => void) => handlers.set(type, [...(handlers.get(type) ?? []), handler])
  const page = { visibilityState: 'visible', addEventListener: on }
  return { window: { addEventListener: on }, document: page, fire: (type: string) => handlers.get(type)?.forEach((handler) => handler()), page }
}

/** Imports a fresh copy of the store, which reads the save as the app does at startup. */
async function startStore(saved?: unknown) {
  vi.resetModules()
  const storage = memoryStorage(saved)
  const page = fakePage()
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('window', page.window)
  vi.stubGlobal('document', page.document)
  const store = await import('./store')
  return { store, storage, page }
}

const stored = (storage: ReturnType<typeof memoryStorage>) => JSON.parse(storage.items.get(KEY) ?? '{}')

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('load: the saved loop is checked before it is used', () => {
  it('loads a loop saved by this version unchanged, value for value', async () => {
    const { store: first } = await startStore()
    const tracks = first.defaultTracks()
    tracks[0].notes = [{ start: 0, duration: 0.25, note: 0, velocity: 0.8 }, { start: 30.5, duration: 0.25, note: 2, velocity: 1 }]
    tracks[1].notes = [{ start: 0.75, duration: 1.25, note: 60, velocity: 0.55 }, { start: 63, duration: 1, note: 72, velocity: 0.9 }]
    // Recorded off the grid, at MIDI velocity 1, and by a short-gate 1/32 arpeggio: still saved values to keep.
    tracks[3].notes = [{ start: 0.1, duration: 0.03, note: 64, velocity: 1 / 127 }, { start: 7.3, duration: 0.004166666666666667, note: 67, velocity: 0.7 }]
    tracks[1].knobs = [0.62, 0.1, 0, 0.4, 0.3, 0.2, 0.7]
    tracks[2].muted = true
    const loop = { bpm: 133, bars: 16, tracks, armed: 'keys3', key: 9, scale: 'Phryg', knobs: [0.4, 0.1, 0.2, 0.5, 0.2, 0.3, 0.8, 0.6], quantize: '1/16T', soloTrackId: 'keys1' }
    const save = JSON.parse(JSON.stringify({ lang: 'en', lessonsDone: { firstBeat: true }, ...loop }))

    const { store } = await startStore(save)
    const state = store.get()
    expect({ bpm: state.bpm, bars: state.bars, tracks: state.tracks, armed: state.armed, key: state.key, scale: state.scale, knobs: state.knobs, quantize: state.quantize, soloTrackId: state.soloTrackId }).toEqual(loop)
    expect(state.lessonsDone).toEqual({ firstBeat: true })
  })

  it('keeps a note longer than the loop after the loop was shortened', async () => {
    const { store: first } = await startStore()
    const tracks = first.defaultTracks()
    // A 4-bar loop with an 8-beat note, then set to 1 bar: setBars keeps the note's length.
    tracks[1].notes = [{ start: 0, duration: 8, note: 60, velocity: 0.6 }]
    const { store } = await startStore(JSON.parse(JSON.stringify({ bars: 1, tracks })))
    expect(store.get().bars).toBe(1)
    expect(store.get().tracks[1].notes).toEqual([{ start: 0, duration: 8, note: 60, velocity: 0.6 }])
  })

  it('falls back to the default loop when the saved tracks are not a loop, and keeps every other setting', async () => {
    for (const tracks of ['oops', [], { drums: true }]) {
      const { store } = await startStore({ lang: 'en', lessonsDone: { firstBeat: true }, bpm: 120, tracks, armed: 'keys2', soloTrackId: 'keys2' })
      const state = store.get()
      expect(state.tracks).toEqual(store.defaultTracks())
      expect(state.lang).toBe('en')
      expect(state.lessonsDone).toEqual({ firstBeat: true })
      expect(state.bpm).toBe(120)
      expect(state.armed).toBe('keys2')
      expect(state.soloTrackId).toBe('keys2')
    }
  })

  it('falls back field by field for the loop settings that do not fit', async () => {
    const { store } = await startStore({ lang: 'en', bpm: 'fast', bars: 40, key: 'C', scale: 'constructor', quantize: 'toString', knobs: [2], armed: 'drums' })
    const state = store.get()
    expect({ bpm: state.bpm, bars: state.bars, key: state.key, scale: state.scale, quantize: state.quantize, knobs: state.knobs, armed: state.armed }).toEqual({
      bpm: 96, bars: 2, key: 0, scale: 'Maj', quantize: '1/16', knobs: [0.5, 0, 0, 0.5, 0.2, 0, 0.8, 0.8], armed: 'keys1',
    })
    expect(state.lang).toBe('en')
  })

  it('drops a solo track that is not in the loaded track set', async () => {
    const { store } = await startStore({ tracks: 'oops', soloTrackId: 'keys9' })
    expect(store.get().soloTrackId).toBeNull()
  })
})

describe('saving', () => {
  it('still waits 400 ms after a change before writing it', async () => {
    vi.useFakeTimers()
    const { store, storage } = await startStore()
    store.set({ bpm: 101 })
    vi.advanceTimersByTime(399)
    expect(storage.items.has(KEY)).toBe(false)
    vi.advanceTimersByTime(1)
    expect(stored(storage).bpm).toBe(101)
  })

  it('writes a pending change at once when the page is hidden or closed', async () => {
    vi.useFakeTimers()
    const { store, storage, page } = await startStore()
    store.set({ bpm: 102 })
    page.fire('pagehide')
    expect(stored(storage).bpm).toBe(102)

    store.set({ bpm: 103 })
    page.page.visibilityState = 'hidden'
    page.fire('visibilitychange')
    expect(stored(storage).bpm).toBe(103)
  })

  it('writes nothing on hide when no change is waiting', async () => {
    const { storage, page } = await startStore()
    page.fire('pagehide')
    expect(storage.items.has(KEY)).toBe(false)
  })
})
