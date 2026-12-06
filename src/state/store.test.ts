import { afterEach, describe, expect, it, vi } from 'vitest'

// Sound is not what these tests check, and Web Audio does not exist here: every engine call does nothing.
vi.mock('../audio/engine', () => ({
  Engine: class {
    constructor() {
      return new Proxy({}, { get: () => () => undefined })
    }
  },
  encodeWav: () => new Uint8Array(),
}))

const KEY = 'compas.v1'
const REJECTED = 'compas.v1.rejected'

/** A local storage that lives in a Map, so each test starts the store from the save it gives. */
function memoryStorage(text?: string) {
  const items = new Map<string, string>(text === undefined ? [] : [[KEY, text]])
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
async function startStore(saved?: unknown, text = saved === undefined ? undefined : JSON.stringify(saved)) {
  vi.resetModules()
  const storage = memoryStorage(text)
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

describe('load: a malformed track costs only itself, and the save it replaced is kept', () => {
  /** A loop as the app saves it, with notes, knobs and a muted layer, through JSON. */
  async function savedLoop() {
    const { store } = await startStore()
    const tracks = store.defaultTracks()
    tracks[0].notes = [{ start: 0, duration: 0.25, note: 0, velocity: 0.8 }]
    tracks[1].notes = [{ start: 0.75, duration: 1.25, note: 60, velocity: 0.55 }]
    tracks[1].knobs = [0.62, 0.1, 0, 0.4, 0.3, 0.2, 0.7]
    tracks[2].muted = true
    tracks[3].notes = [{ start: 7.3, duration: 0.004166666666666667, note: 67, velocity: 1 / 127 }]
    return { defaults: store.defaultTracks(), save: JSON.parse(JSON.stringify({ lang: 'en', bpm: 110, bars: 2, tracks, armed: 'keys3', soloTrackId: 'keys1' })) }
  }

  it('replaces a malformed track by its default, keeps the other three value for value and the raw save under compas.v1.rejected', async () => {
    const { defaults, save } = await savedLoop()
    const valid = JSON.parse(JSON.stringify(save.tracks))
    save.tracks[2] = { id: 'keys2', kind: 'keys', sound: 'subbass', notes: 'lost' }
    const text = JSON.stringify(save)

    const { store, storage } = await startStore(save, text)
    const state = store.get()
    expect(state.tracks).toEqual([valid[0], valid[1], defaults[2], valid[3]])
    expect({ bpm: state.bpm, bars: state.bars, armed: state.armed, soloTrackId: state.soloTrackId, lang: state.lang }).toEqual({
      bpm: 110, bars: 2, armed: 'keys3', soloTrackId: 'keys1', lang: 'en',
    })
    expect(storage.items.get(REJECTED)).toBe(text)
    expect(storage.items.get(KEY)).toBe(text)
  })

  it('writes no compas.v1.rejected for a save that loads as it was', async () => {
    const { save } = await savedLoop()
    const { store, storage } = await startStore(save)
    expect(store.get().tracks).toEqual(save.tracks)
    expect(storage.items.has(REJECTED)).toBe(false)
  })

  it('writes no compas.v1.rejected for a save the store wrote itself', async () => {
    vi.useFakeTimers()
    const { store, storage, page } = await startStore()
    const tracks = store.defaultTracks()
    tracks[0].notes = [{ start: 63, duration: 0.25, note: 15, velocity: 1 }]
    tracks[2].notes = [{ start: 0.1, duration: 64, note: 36, velocity: 1 / 127 }]
    store.set({ bars: 16, bpm: 133, key: 9, scale: 'Phryg', quantize: '1/16T', armed: 'keys2', tracks, knobs: [0.4, 0.1, 0.2, 0.5, 0.2, 0.3, 0.8, 0.6] })
    page.fire('pagehide')
    const text = storage.items.get(KEY)

    const { store: next, storage: nextStorage } = await startStore(undefined, text)
    expect(next.get().tracks).toEqual(tracks)
    expect(nextStorage.items.has(REJECTED)).toBe(false)
  })

  it('still falls back to the default loop for tracks that are not a list, and keeps the raw save', async () => {
    const text = JSON.stringify({ lang: 'en', tracks: 'oops', armed: 'keys2' })
    const { store, storage } = await startStore(undefined, text)
    expect(store.get().tracks).toEqual(store.defaultTracks())
    expect(store.get().armed).toBe('keys2')
    expect(storage.items.get(REJECTED)).toBe(text)
  })

  it('keeps a save that cannot be read at all', async () => {
    for (const text of ['{"lang":"en","tracks":[', '[1,2]']) {
      const { store, storage } = await startStore(undefined, text)
      expect(store.get().tracks).toEqual(store.defaultTracks())
      expect(storage.items.get(REJECTED)).toBe(text)
    }
  })

  it('still loads the save when the copy cannot be written', async () => {
    const { save } = await savedLoop()
    save.bpm = 'fast'
    vi.resetModules()
    const storage = memoryStorage(JSON.stringify(save))
    const page = fakePage()
    vi.stubGlobal('localStorage', { ...storage, setItem: () => { throw new Error('QuotaExceededError') } })
    vi.stubGlobal('window', page.window)
    vi.stubGlobal('document', page.document)
    const store = await import('./store')
    expect(store.get().tracks).toEqual(save.tracks)
    expect(store.get().lang).toBe('en')
    expect(store.get().bpm).toBe(96)
  })
})

describe('a session saved while the first take is open', () => {
  /**
   * Starts a first take on an empty loop as the red button does, with an audio clock the test moves.
   * The scheduler's tick, which moves `bars` with the playhead, never runs: timers are fake.
   */
  async function firstTake() {
    vi.useFakeTimers()
    const started = await startStore()
    const clock = { now: 0 }
    vi.stubGlobal('AudioContext', class {
      state = 'running'
      baseLatency = 0
      outputLatency = 0
      get currentTime() {
        return clock.now
      }
      resume() {
        return Promise.resolve()
      }
    })
    const performer = await import('./performer')
    performer.toggleRecord()
    const { bpm, openTake, recording } = started.store.get()
    expect({ openTake, recording }).toEqual({ openTake: true, recording: true })
    // One bar of count-in, starting 80 ms after the press: see `play`.
    const at = (beat: number) => (clock.now = 0.08 + (4 + beat) * (60 / bpm))
    return { ...started, performer, at }
  }

  /** Closes the window: the pending save is written, then the app starts again from it. */
  async function reopen(storage: ReturnType<typeof memoryStorage>, page: ReturnType<typeof fakePage>) {
    page.fire('pagehide')
    return (await startStore(undefined, storage.items.get(KEY))).store.get()
  }

  it('keeps a note played in a new bar before the playhead tick reached it', async () => {
    const { store, storage, page, performer, at } = await firstTake()
    at(1.5)
    performer.padDown(0, 0.9)
    at(9.3)
    performer.padDown(2, 0.8)
    expect(store.get().bars).toBe(3)

    const state = await reopen(storage, page)
    expect(state.bars).toBe(3)
    expect(state.tracks[0].notes).toEqual([{ start: 1.5, duration: 0.25, note: 0, velocity: 0.9 }, { start: 9.25, duration: 0.25, note: 2, velocity: 0.8 }])
  })

  // Pinned as they were: a hit just ahead of the first downbeat is the loop's end, and one snapped onto the
  // downbeat after the last bar is the loop starting over, as Stop at that moment would leave it.
  it('still loads a hit just before the first downbeat at the end of the loop, and one snapped onto the next bar at its start', async () => {
    const { storage, page, performer, at } = await firstTake()
    at(-0.3)
    performer.padDown(1, 0.9)
    at(7.98)
    performer.padDown(3, 0.9)

    const state = await reopen(storage, page)
    expect(state.bars).toBe(2)
    expect(state.tracks[0].notes).toEqual([{ start: 7.75, duration: 0.25, note: 1, velocity: 0.9 }, { start: 0, duration: 0.25, note: 3, velocity: 0.9 }])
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

describe('screen theme setting', () => {
  it('starts on the default, keeps a saved theme and drops one it does not know', async () => {
    expect((await startStore()).store.get().screenTheme).toBe('default')
    expect((await startStore({ screenTheme: 'amber' })).store.get().screenTheme).toBe('amber')
    expect((await startStore({ screenTheme: 'neon' })).store.get().screenTheme).toBe('default')
    expect((await startStore({ screenTheme: 'toString' })).store.get().screenTheme).toBe('default')
  })
})

describe('library setting', () => {
  it('starts on both libraries, keeps a saved choice and drops a value it does not know', async () => {
    expect((await startStore()).store.get().library).toBe('both')
    expect((await startStore({ library: 'external' })).store.get().library).toBe('external')
    expect((await startStore({ library: 'everything' })).store.get().library).toBe('both')
  })

  it('persists a change, and never persists the plugin list the main process reports', async () => {
    vi.useFakeTimers()
    const { store, storage } = await startStore()
    store.set({ library: 'own', plugins: [{ id: 'A77EA27C1F184322BBD2AD9373A2B7A0', name: 'mda Piano', vendor: 'mda' }] })
    vi.advanceTimersByTime(500)
    expect(stored(storage).library).toBe('own')
    expect(stored(storage).plugins).toBeUndefined()
  })
})

describe('the side panel in Play', () => {
  it('drops the Guide tab when Learn is turned off in Setup, in both modes, and brings it back when it is on', async () => {
    const { store } = await startStore()
    expect(store.sidePanels({ mode: 'beginner', showLessons: true })).toEqual(['coach', 'arp', 'song'])
    expect(store.sidePanels({ mode: 'pro', showLessons: true })).toEqual(['arp', 'song', 'coach'])
    expect(store.sidePanels({ mode: 'beginner', showLessons: false })).toEqual(['arp', 'song'])
    expect(store.sidePanels({ mode: 'pro', showLessons: false })).toEqual(['arp', 'song'])
  })

  it('starts collapsed on a first run and keeps it open across a restart once opened', async () => {
    vi.useFakeTimers()
    const { store, storage } = await startStore()
    expect(store.get().sidePanelOpen).toBe(false)
    store.set({ sidePanelOpen: true })
    vi.advanceTimersByTime(400)
    expect(stored(storage).sidePanelOpen).toBe(true)
    const restarted = await startStore(stored(storage))
    expect(restarted.store.get().sidePanelOpen).toBe(true)
  })
})

describe('plugin states', () => {
  const piano = 'vst3:A77EA27C1F184322BBD2AD9373A2B7A0'

  it('keeps each layer’s plugin state across a restart and drops a malformed one', async () => {
    const { store } = await startStore({ pluginStates: { keys1: { sound: piano, state: 'AAAA' }, keys2: { sound: piano, state: '!' } } })
    expect(store.get().pluginStates).toEqual({ keys1: { sound: piano, state: 'AAAA' } })
    expect((await startStore({ pluginStates: 'broken' })).store.get().pluginStates).toEqual({})
  })

  it('saves the loop without the plugin states when they do not fit in storage', async () => {
    vi.useFakeTimers()
    const { store, storage } = await startStore()
    const setItem = storage.setItem
    storage.setItem = (key: string, value: string) => {
      if (value.includes('pluginStates":{"keys1"')) throw new DOMException('full', 'QuotaExceededError')
      setItem(key, value)
    }
    store.set({ bpm: 104, pluginStates: { keys1: { sound: piano, state: 'AAAA' } } })
    vi.advanceTimersByTime(400)
    expect(stored(storage).bpm).toBe(104)
    expect(stored(storage).pluginStates).toEqual({})
  })
})

describe('load: the saved arpeggiator', () => {
  it('keeps a saved mode, including the newer ones', async () => {
    const { store } = await startStore({ arp: { mode: 'Wlk', octaves: 2 } })
    expect(store.get().arp.mode).toBe('Wlk')
    expect(store.get().arp.octaves).toBe(2)
  })

  it('loads an unknown mode as the default and keeps the other settings', async () => {
    const { store } = await startStore({ arp: { mode: 'Nope', division: '1/16', swing: 60 } })
    expect(store.get().arp.mode).toBe('Up')
    expect(store.get().arp.division).toBe('1/16')
    expect(store.get().arp.swing).toBe(60)
    expect(store.get().arp.steps).toHaveLength(16)
  })
})

describe('load: the key map setting', () => {
  it('starts as snap, keeps a saved one and falls back to snap for one it does not know', async () => {
    expect((await startStore()).store.useStore.getState().keyMap).toBe('snap')
    expect((await startStore({ keyMap: 'white' })).store.useStore.getState().keyMap).toBe('white')
    expect((await startStore({ keyMap: 'spread' })).store.useStore.getState().keyMap).toBe('snap')
    expect((await startStore({ keyMap: 3 })).store.useStore.getState().keyMap).toBe('snap')
  })
})
