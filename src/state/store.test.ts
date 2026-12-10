import { afterEach, describe, expect, it, vi } from 'vitest'

// Web Audio does not exist here: every engine call does nothing, and is only recorded for the MIDI out tests.
const engineCalls = vi.hoisted(() => [] as { name: string; args: unknown[] }[])
vi.mock('../audio/engine', () => ({
  Engine: class {
    constructor() {
      return new Proxy({}, { get: (_, name) => (...args: unknown[]) => void engineCalls.push({ name: String(name), args }) })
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

describe('the side panel', () => {
  it('drops the Guide tab when Learn is turned off in Setup, in both modes, and brings it back when it is on', async () => {
    const { store } = await startStore()
    expect(store.sidePanels({ view: 'play', mode: 'beginner', showLessons: true })).toEqual(['coach', 'arp'])
    expect(store.sidePanels({ view: 'play', mode: 'pro', showLessons: true })).toEqual(['arp', 'samples', 'coach'])
    expect(store.sidePanels({ view: 'play', mode: 'beginner', showLessons: false })).toEqual(['arp'])
    expect(store.sidePanels({ view: 'play', mode: 'pro', showLessons: false })).toEqual(['arp', 'samples'])
  })

  it('shows Groove its own guide, and no arpeggiator, which Groove keys do not go through', async () => {
    const { store } = await startStore()
    expect(store.sidePanels({ view: 'groove', mode: 'beginner', showLessons: true })).toEqual(['coach'])
    expect(store.sidePanels({ view: 'groove', mode: 'pro', showLessons: false })).toEqual(['samples', 'coach'])
  })

  it('keeps the Groove panel apart from the Play one, so opening it in Play does not narrow the grid', async () => {
    vi.useFakeTimers()
    const { store, storage } = await startStore()
    store.set({ sidePanelOpen: true })
    expect(store.get().groovePanelOpen).toBe(false)
    store.set({ groovePanelOpen: true })
    vi.advanceTimersByTime(400)
    expect((await startStore(stored(storage))).store.get().groovePanelOpen).toBe(true)
  })

  it('opens on the Guide when the saved tab no longer exists (the old Project tab)', async () => {
    const { store } = await startStore({ panel: 'song' })
    expect(store.get().panel).toBe('coach')
    expect((await startStore({ panel: 'samples' })).store.get().panel).toBe('samples')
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

describe('load: the clock settings', () => {
  it('starts on the internal clock to the performance port with no MIDI metronome, as before these settings', async () => {
    const { store } = await startStore({ clockOut: true })
    expect(store.get().clockSource).toBe('internal')
    expect(store.get().clockOutTo).toBe('performance')
    expect(store.get().metronomeMidi).toBe(false)
    expect(store.get().clockOut).toBe(true)
  })

  it('keeps saved choices', async () => {
    const { store } = await startStore({ clockSource: 'follow', clockOutTo: 'both', metronomeMidi: true })
    expect(store.get().clockSource).toBe('follow')
    expect(store.get().clockOutTo).toBe('both')
    expect(store.get().metronomeMidi).toBe(true)
  })

  it('falls back to the defaults for values it does not know', async () => {
    const { store } = await startStore({ clockSource: 'usb', clockOutTo: 'toString', metronomeMidi: 'yes' })
    expect(store.get().clockSource).toBe('internal')
    expect(store.get().clockOutTo).toBe('performance')
    expect(store.get().metronomeMidi).toBe(false)
  })
})

/**
 * The performer on a fake MIDI helper (the Windows path): ports named like the MPK's, every send recorded with the
 * time it is due, and the audio clock and `performance.now` moved together by the test.
 */
async function startMidi(save: object = {}) {
  vi.resetModules()
  vi.useFakeTimers()
  engineCalls.length = 0
  const clock = { now: 0 }
  const listeners = new Set<(event: unknown) => void>()
  const sent: { port: string; data: number[]; at: number }[] = []
  const port = (id: string) => ({ id, name: id.slice(id.indexOf(':') + 1, id.lastIndexOf('#')), open: true })
  const fire = (event: unknown) => listeners.forEach((listener) => listener(event))
  const bridge = {
    available: async () => true,
    connect: async () => {
      fire({ type: 'ports', inputs: ['in:MPK mini IV#0', 'in:MIDIIN2 (MPK mini IV)#0'].map(port), outputs: ['out:MPK mini IV#0', 'out:MIDIOUT2 (MPK mini IV)#0', 'out:MIDIOUT5 (MPK mini IV)#0'].map(port) })
      return true
    },
    release: async () => undefined,
    send: (id: string, data: number[], delayMs: number) => void sent.push({ port: id, data, at: clock.now + delayMs / 1000 }),
    onEvent: (listener: (event: unknown) => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
  const storage = memoryStorage(JSON.stringify(save))
  vi.stubGlobal('localStorage', storage)
  const page = { addEventListener: () => undefined, visibilityState: 'visible', querySelectorAll: () => [], compas: { midi: bridge } }
  vi.stubGlobal('window', page)
  vi.stubGlobal('document', page)
  vi.stubGlobal('performance', { now: () => clock.now * 1000 })
  vi.stubGlobal('AudioContext', class { get currentTime() { return clock.now } state = 'running' })
  const store = await import('./store')
  const performer = await import('./performer')
  await performer.connectMidi()
  /** Moves both clocks to `seconds`, letting the scheduler run on the way. */
  const runTo = (seconds: number) => {
    while (clock.now < seconds - 1e-9) {
      const step = Math.min(0.005, seconds - clock.now)
      clock.now += step
      vi.advanceTimersByTime(step * 1000)
    }
  }
  const input = (data: number[], from = 'in:MPK mini IV#0') => fire({ type: 'midi', port: from, data })
  /** Sends to a port whose first byte is `status` (the MPK's SysEx and identity request are not what these tests read). */
  const to = (id: string, status?: number) => sent.filter((s) => s.port === id && s.data[0] !== 0xf0 && (status === undefined || s.data[0] === status))
  return { store, performer, clock, sent, runTo, input, to, fire }
}

const PERFORMANCE = 'out:MPK mini IV#0'
const DIN = 'out:MIDIOUT5 (MPK mini IV)#0'
const DAW = 'out:MIDIOUT2 (MPK mini IV)#0'

describe('MIDI clock out', () => {
  it('sends Start, 24 pulses a beat and Stop to the performance port only, as before the clock settings', async () => {
    const s = await startMidi({ clockOut: true, bpm: 120 })
    s.performer.play()
    s.runTo(1.05)
    s.performer.stop()
    expect(s.to(PERFORMANCE, 0xfa)).toHaveLength(1)
    expect(s.to(PERFORMANCE, 0xfc)).toHaveLength(1)
    const pulses = s.to(PERFORMANCE, 0xf8)
    // Half a second a beat: 24 pulses every 0.5 s, sent up to the scheduler's lookahead.
    expect(pulses.length).toBeGreaterThanOrEqual(48)
    expect(pulses[24].at - pulses[0].at).toBeCloseTo(0.5, 6)
    expect(s.to(DIN)).toEqual([])
    // The DAW port gets the MPK's button lights, never the clock.
    expect([...s.to(DAW, 0xf8), ...s.to(DAW, 0xfa), ...s.to(DAW, 0xfc)]).toEqual([])
  })

  it('sends nothing with the clock off', async () => {
    const s = await startMidi({ bpm: 120 })
    s.performer.play()
    s.runTo(1)
    s.performer.stop()
    expect(s.to(PERFORMANCE)).toEqual([])
  })

  it('goes to the DIN port alone, or to both, when chosen', async () => {
    const din = await startMidi({ clockOut: true, clockOutTo: 'din' })
    din.performer.play()
    din.runTo(0.3)
    expect(din.to(DIN, 0xfa)).toHaveLength(1)
    expect(din.to(DIN, 0xf8).length).toBeGreaterThan(0)
    expect(din.to(PERFORMANCE)).toEqual([])
    const both = await startMidi({ clockOut: true, clockOutTo: 'both' })
    both.performer.play()
    both.runTo(0.3)
    expect(both.to(DIN, 0xf8).length).toBe(both.to(PERFORMANCE, 0xf8).length)
    expect(both.to(DAW, 0xf8)).toEqual([])
  })
})

describe('MIDI metronome', () => {
  it('plays note 76 on the bar and 77 on the beats on channel 10, on the click times, when turned on', async () => {
    const s = await startMidi({ metronomeMidi: true, metronome: true, bpm: 120 })
    s.performer.play()
    // Beats every 0.5 s from 0.08 s; the scheduler looks 0.2 s ahead, so beat 4 (2.08 s) is not sent yet.
    s.runTo(1.75)
    const ons = s.to(PERFORMANCE, 0x99)
    expect(ons.map((on) => on.data)).toEqual([[0x99, 76, 100], [0x99, 77, 100], [0x99, 77, 100], [0x99, 77, 100]])
    expect(ons[1].at - ons[0].at).toBeCloseTo(0.5, 6)
    expect(s.to(PERFORMANCE, 0x89).map((off) => off.data[1])).toEqual([76, 77, 77, 77])
  })

  it('sends no notes by default', async () => {
    const s = await startMidi({ metronome: true })
    s.performer.play()
    s.runTo(1)
    expect(s.to(PERFORMANCE, 0x99)).toEqual([])
  })
})

/** Pulses at `bpm` from `from` seconds for `beats` beats, through the given input. */
function pulseFor(s: Awaited<ReturnType<typeof startMidi>>, bpm: number, from: number, beats: number) {
  const gap = 60 / bpm / 24
  for (let i = 0; i < beats * 24; i++) {
    s.runTo(from + i * gap)
    s.input([0xf8])
  }
  return from + beats * 24 * gap
}

describe('MIDI clock in, internal clock (as before)', () => {
  it('shows the tempo of a clock coming in while the app sends none, and ignores Start and Stop', async () => {
    const s = await startMidi({ bpm: 120 })
    s.input([0xfa])
    pulseFor(s, 100, 0.01, 3)
    expect(s.store.get().bpm).toBe(100)
    expect(s.store.get().playing).toBe(false)
  })

  it('keeps its own tempo while it sends the clock', async () => {
    const s = await startMidi({ bpm: 120, clockOut: true })
    pulseFor(s, 100, 0.01, 3)
    expect(s.store.get().bpm).toBe(120)
  })
})

describe('MIDI clock in, follow', () => {
  it('takes the tempo, and Start and Stop play and stop the transport', async () => {
    const s = await startMidi({ bpm: 120, clockSource: 'follow' })
    s.runTo(0.01)
    s.input([0xfa])
    expect(s.store.get().playing).toBe(true)
    const end = pulseFor(s, 100, 0.02, 4)
    expect(s.store.get().bpm).toBe(100)
    s.runTo(end)
    s.input([0xfc])
    expect(s.store.get().playing).toBe(false)
  })

  it('sends no clock, Start or Stop while following, even with the clock out on', async () => {
    const s = await startMidi({ clockSource: 'follow', clockOut: true })
    s.input([0xfa])
    pulseFor(s, 120, 0.01, 2)
    s.input([0xfc])
    s.performer.play()
    s.runTo(1.5)
    expect(s.to(PERFORMANCE)).toEqual([])
  })

  it('continues from the song position it was sent', async () => {
    const s = await startMidi({ bpm: 120, clockSource: 'follow' })
    s.runTo(0.1)
    // 16 sixteenths: bar 2.
    s.input([0xf2, 16, 0])
    s.input([0xfb])
    expect(s.store.get().playing).toBe(true)
    s.runTo(0.18)
    expect(s.performer.positionBeats()).toBeCloseTo(4, 2)
  })

  it('continues where Stop left it', async () => {
    const s = await startMidi({ bpm: 120, clockSource: 'follow' })
    s.runTo(0.01)
    s.input([0xfa])
    const end = pulseFor(s, 120, 0.01, 2)
    s.runTo(end)
    s.input([0xfc])
    s.runTo(end + 1)
    s.input([0xfb])
    s.runTo(end + 1 + 0.08)
    expect(s.performer.positionBeats()).toBeCloseTo(2, 2)
  })

  it('stays on the beat of a clock whose tempo is not a whole number', async () => {
    const s = await startMidi({ bpm: 120, clockSource: 'follow' })
    const bpm = 121.4
    s.runTo(0.01)
    s.input([0xfa])
    const beats = 40
    const end = pulseFor(s, bpm, 0.01, beats)
    expect(s.store.get().bpm).toBe(121)
    s.runTo(end)
    // The transport is START_LEAD (0.08 s) behind the pulses, by design; without the phase lock it would drift
    // 0.4 BPM for 20 s, about 0.13 beats.
    const expected = (end - 0.01 - 0.08) / (60 / bpm)
    expect(Math.abs(s.performer.positionBeats() - expected)).toBeLessThan(0.03)
  })

  it('takes the clock from one input only, so a clock repeated on a second port is not counted twice', async () => {
    const s = await startMidi({ bpm: 120, clockSource: 'follow' })
    const gap = 60 / 100 / 24
    for (let i = 0; i < 72; i++) {
      s.runTo(0.01 + i * gap)
      s.input([0xf8])
      s.input([0xf8], 'in:MIDIIN2 (MPK mini IV)#0')
    }
    expect(s.store.get().bpm).toBe(100)
  })

  it('ignores Start, Stop and Song Position with the internal clock', async () => {
    const s = await startMidi({ bpm: 120 })
    s.input([0xf2, 16, 0])
    s.input([0xfb])
    expect(s.store.get().playing).toBe(false)
  })
})

/** A one-bar loop: a kick at the start, and a keys layer with a one-beat C4 on beat 2, both optionally sending MIDI. */
const midiLoop = (keysOut?: object, drumsOut?: object) => ({
  bpm: 120,
  bars: 1,
  armed: 'keys1',
  armedPads: 'drums',
  tracks: [
    { id: 'drums', kind: 'drums', sound: '808', volume: 0.8, muted: false, notes: [{ start: 0, duration: 0.25, note: 1, velocity: 1 }], ...(drumsOut ? { midiOut: drumsOut } : {}) },
    { id: 'keys1', kind: 'keys', sound: 'epiano', volume: 0.8, muted: false, notes: [{ start: 1, duration: 1, note: 60, velocity: 0.5 }], ...(keysOut ? { midiOut: keysOut } : {}) },
  ],
})
const toDin = (channel: number, mode: 'external' | 'both') => ({ port: 'MIDIOUT5 (MPK mini IV)', channel, mode })
/** Engine notes played on a channel. */
const appNotes = (channel: string) => engineCalls.filter((call) => (call.name === 'playNote' || call.name === 'noteOn' || call.name === 'drum') && call.args[0] === channel)

describe('MIDI out per loop layer', () => {
  it('sends a layer’s loop notes to its port and channel on the note’s audio-clock time, and only there with External', async () => {
    const s = await startMidi(midiLoop(toDin(3, 'external')))
    s.performer.play()
    s.runTo(1.3)
    // Beat 2 of the loop starts 0.08 s + 0.5 s after Play, and lasts half a second.
    expect(s.to(DIN, 0x92)).toEqual([{ port: DIN, data: [0x92, 60, 64], at: expect.closeTo(0.58, 6) }])
    expect(s.to(DIN, 0x82)).toEqual([{ port: DIN, data: [0x82, 60, 0], at: expect.closeTo(1.08, 6) }])
    expect(appNotes('keys1')).toEqual([])
    // The other layer still sounds in the app and sends nothing.
    expect(appNotes('drums')).toHaveLength(1)
    expect(s.to(PERFORMANCE, 0x99)).toEqual([])
  })

  it('sends and sounds with Both', async () => {
    const s = await startMidi(midiLoop(toDin(1, 'both')))
    s.performer.play()
    s.runTo(0.7)
    expect(s.to(DIN, 0x90)).toHaveLength(1)
    expect(appNotes('keys1')).toHaveLength(1)
  })

  it('sends no note off far ahead: each is sent within the scheduler’s lookahead of its time', async () => {
    const s = await startMidi(midiLoop(toDin(1, 'external')))
    const sentAt: number[] = []
    s.performer.play()
    while (s.clock.now < 1.3) {
      const before = s.to(DIN, 0x80).length
      s.runTo(s.clock.now + 0.025)
      if (s.to(DIN, 0x80).length > before) sentAt.push(s.clock.now)
    }
    expect(sentAt).toHaveLength(1)
    expect(1.08 - sentAt[0]).toBeLessThan(0.25)
  })

  it('plays a pad layer’s hits as notes 36 and up', async () => {
    const s = await startMidi(midiLoop(undefined, toDin(10, 'external')))
    s.performer.play()
    s.runTo(0.3)
    expect(s.to(DIN, 0x99).map((sent) => sent.data)).toEqual([[0x99, 37, 127]])
    expect(appNotes('drums')).toEqual([])
  })

  it('ends a sounding note on Stop, stamped after its own note on', async () => {
    const s = await startMidi(midiLoop(toDin(1, 'external')))
    s.performer.play()
    s.runTo(0.45)
    // The note on (0.58 s) is already sent; Stop comes before it is heard.
    expect(s.to(DIN, 0x90)).toHaveLength(1)
    s.performer.stop()
    const offs = s.to(DIN, 0x80)
    expect(offs).toHaveLength(1)
    expect(offs[0].at).toBeGreaterThan(0.58)
    expect(offs[0].at).toBeLessThan(0.6)
  })

  it('ends a sounding note when its layer is muted', async () => {
    const s = await startMidi(midiLoop(toDin(1, 'external')))
    s.performer.play()
    s.runTo(0.7)
    expect(s.to(DIN, 0x80)).toEqual([])
    s.store.updateTrack('keys1', { muted: true })
    s.runTo(0.75)
    const [off] = s.to(DIN, 0x80)
    expect(off.data).toEqual([0x80, 60, 0])
    // At the scheduler's next look, not at the note's end (1.08 s).
    expect(off.at).toBeGreaterThanOrEqual(0.7)
    expect(off.at).toBeLessThan(0.73)
    s.runTo(2.7)
    // Muted, the next pass sends nothing.
    expect(s.to(DIN, 0x90)).toHaveLength(1)
  })

  it('ends a sounding note when the layer’s output changes, as one undo step', async () => {
    const s = await startMidi(midiLoop(toDin(1, 'external')))
    s.performer.play()
    s.runTo(0.7)
    s.performer.setLayerMidiOut('keys1', toDin(2, 'external'))
    s.runTo(0.75)
    expect(s.to(DIN, 0x80)).toHaveLength(1)
    expect(s.store.get().tracks[1].midiOut).toEqual(toDin(2, 'external'))
    s.performer.undo()
    expect(s.store.get().tracks[1].midiOut).toEqual(toDin(1, 'external'))
    s.performer.setLayerMidiOut('keys1', undefined)
    expect(s.store.get().tracks[1].midiOut).toBeUndefined()
  })

  it('skips a port that is not connected, without an error, and the layer stays silent with External', async () => {
    const s = await startMidi(midiLoop({ port: 'Gone synth', channel: 1, mode: 'external' }))
    s.performer.play()
    s.runTo(1.3)
    s.performer.stop()
    // Only the MPK's button lights (notes on channel 7 to its DAW port) go out.
    expect(s.sent.filter((sent) => sent.port !== DAW && sent.data[0] >= 0x80 && sent.data[0] < 0xa0)).toEqual([])
    expect(appNotes('keys1')).toEqual([])
  })

  it('ends a note before the same pitch starts again right where it ends', async () => {
    const loop = midiLoop(toDin(1, 'external'))
    loop.tracks[1].notes = [{ start: 1, duration: 1, note: 60, velocity: 0.5 }, { start: 2, duration: 1, note: 60, velocity: 0.5 }]
    const s = await startMidi(loop)
    s.performer.play()
    s.runTo(1.3)
    const notes = s.sent.filter((sent) => sent.port === DIN)
    expect(notes.map((sent) => sent.data[0])).toEqual([0x90, 0x80, 0x90])
    // Sent in order and stamped in order, at least the helper's whole millisecond apart.
    expect(notes[2].at - notes[1].at).toBeGreaterThanOrEqual(0.0015)
    expect(notes[1].at).toBeGreaterThan(notes[0].at)
  })

  it('sends one note when two layers double a pitch on the same port and channel at once', async () => {
    const loop = midiLoop(toDin(1, 'external'), toDin(1, 'external'))
    // Pad 16 plays note 51; the keys play 51 on the same beat.
    loop.tracks[0].notes = [{ start: 1, duration: 0.25, note: 15, velocity: 1 }]
    loop.tracks[1].notes = [{ start: 1, duration: 1, note: 51, velocity: 0.5 }]
    const s = await startMidi(loop)
    s.performer.play()
    s.runTo(1.3)
    const notes = s.sent.filter((sent) => sent.port === DIN)
    // It sounds once, held the longer of the two lengths.
    expect(notes.map((sent) => sent.data[0])).toEqual([0x90, 0x80])
    expect(notes[1].at).toBeCloseTo(1.08, 6)
  })

  it('forgets the notes of a port that went away, and carries on', async () => {
    const s = await startMidi(midiLoop(toDin(1, 'external')))
    s.performer.play()
    s.runTo(0.7)
    s.fire({ type: 'ports', inputs: [], outputs: [{ id: PERFORMANCE, name: 'MPK mini IV', open: true }] })
    s.runTo(1.0)
    s.performer.stop()
    expect(s.to(DIN, 0x80)).toEqual([])
    expect(s.store.get().playing).toBe(false)
  })

  it('never sends a layer’s notes to the MPK’s control ports, even when a song names one', async () => {
    const s = await startMidi(midiLoop({ port: 'MIDIOUT2 (MPK mini IV)', channel: 1, mode: 'both' }))
    s.performer.play()
    s.runTo(1.3)
    expect(s.to(DAW, 0x90)).toEqual([])
  })

  it('sends live keys as they are played and released', async () => {
    const s = await startMidi(midiLoop(toDin(5, 'external')))
    s.runTo(0.1)
    s.performer.keyDown(64, 0.75, 'midi')
    expect(s.to(DIN, 0x94)).toEqual([{ port: DIN, data: [0x94, 64, 95], at: expect.closeTo(0.1, 6) }])
    s.runTo(0.4)
    expect(s.to(DIN, 0x84)).toEqual([])
    s.performer.keyUp(64, 'midi')
    expect(s.to(DIN, 0x84)).toEqual([{ port: DIN, data: [0x84, 64, 0], at: expect.closeTo(0.4, 6) }])
    expect(appNotes('keys1')).toEqual([])
  })

  it('sounds every layer in the app as before when none has a MIDI out', async () => {
    const s = await startMidi(midiLoop())
    s.performer.play()
    s.runTo(0.7)
    expect(appNotes('keys1')).toHaveLength(1)
    expect(appNotes('drums')).toHaveLength(1)
    // Only the MPK's button lights (notes on channel 7 to its DAW port) go out.
    expect(s.sent.filter((sent) => sent.port !== DAW && sent.data[0] >= 0x80 && sent.data[0] < 0xa0)).toEqual([])
  })
})

describe('MIDI out per Groove track', () => {
  it('sends a Groove synth track’s steps, and a drum track’s hits as its pad’s note, on their own channels', async () => {
    const { store: first } = await startStore()
    const groove = structuredClone(first.get().groove)
    const synth = groove.tracks.findIndex((track) => track.kind === 'synth')
    const kick = groove.tracks.findIndex((track) => track.kind === 'drums')
    groove.tracks[synth].midiOut = toDin(2, 'external')
    groove.tracks[kick].midiOut = toDin(10, 'both')
    groove.parts[0].steps[synth][4] = { notes: [62], velocity: 1, gate: 2 }
    groove.parts[0].steps[kick][0] = { notes: [], velocity: 1, gate: 1 }
    const s = await startMidi({ bpm: 120, groove, view: 'groove' })
    s.store.set({ view: 'groove' })
    s.performer.play()
    s.runTo(1.2)
    // Step 5 is a beat in (0.58 s); two steps at 120 BPM are a quarter second, held to 90 % as the app holds it.
    expect(s.to(DIN, 0x91)).toEqual([{ port: DIN, data: [0x91, 62, 127], at: expect.closeTo(0.58, 6) }])
    expect(s.to(DIN, 0x81)[0].at).toBeCloseTo(0.58 + 0.25 * 0.9, 6)
    expect(s.to(DIN, 0x99)[0].data).toEqual([0x99, 36 + groove.tracks[kick].pad, 127])
    expect(appNotes(`groove:${groove.tracks[synth].id}`)).toEqual([])
    expect(appNotes(`groove:${groove.tracks[kick].id}`).length).toBeGreaterThan(0)
  })

  it('changes a track’s output as one undo step', async () => {
    const s = await startMidi({})
    s.performer.setGrooveMidiOut(0, toDin(4, 'both'))
    expect(s.store.get().groove.tracks[0].midiOut).toEqual(toDin(4, 'both'))
    s.performer.undo()
    expect(s.store.get().groove.tracks[0].midiOut).toBeUndefined()
  })
})

describe('load: MIDI out on the saved loop', () => {
  it('keeps a layer’s MIDI out and is not taken for a changed save', async () => {
    const { store, storage } = await startStore(midiLoop(toDin(3, 'external')))
    expect(store.get().tracks[1].midiOut).toEqual(toDin(3, 'external'))
    expect(storage.items.has(REJECTED)).toBe(false)
  })

  it('drops a malformed one and keeps the layer', async () => {
    const { store } = await startStore(midiLoop({ port: 'Synth', channel: 99, mode: 'both' }))
    expect(store.get().tracks[1].notes).toHaveLength(1)
    expect(store.get().tracks[1].midiOut).toBeUndefined()
  })
})

describe('MIDI out and clock follow regressions', () => {
  it('sends the note off of a pad hit on an External layer before anything started the engine', async () => {
    const s = await startMidi(midiLoop(undefined, toDin(10, 'external')))
    s.performer.padDown(2, 0.8)
    s.performer.padUp(2)
    s.runTo(0.5)
    expect(s.to(DIN, 0x99).map((sent) => sent.data)).toEqual([[0x99, 38, 102]])
    expect(s.to(DIN, 0x89).map((sent) => sent.data)).toEqual([[0x89, 38, 0]])
  })

  it('sends the note off of a previewed note on an External layer before anything started the engine', async () => {
    const s = await startMidi(midiLoop(toDin(1, 'external')))
    const track = s.store.get().tracks[1]
    s.performer.previewNote(track, track.notes[0])
    s.runTo(1)
    expect(s.to(DIN, 0x80)).toHaveLength(1)
  })

  it('stamps an off on Stop at least 10 ms after its on, for a note queued 50 ms ahead', async () => {
    const s = await startMidi(midiLoop(toDin(1, 'external')))
    s.performer.play()
    s.runTo(0.53)
    const [on] = s.to(DIN, 0x90)
    expect(on.at - s.clock.now).toBeGreaterThan(0.04)
    s.performer.stop()
    const [off] = s.to(DIN, 0x80)
    expect(off.at - on.at).toBeGreaterThanOrEqual(0.01 - 1e-9)
  })

  it('keeps every off at least 10 ms after its on and 10 ms before a retrigger of its pitch', async () => {
    const loop = midiLoop(toDin(1, 'external'))
    // A note 5 ms long, then the same pitch again a 1/64 note (31 ms) after it starts.
    loop.tracks[1].notes = [{ start: 1, duration: 0.01, note: 60, velocity: 0.5 }, { start: 1.0625, duration: 0.5, note: 60, velocity: 0.5 }]
    const s = await startMidi(loop)
    s.performer.play()
    s.runTo(1.5)
    const notes = s.to(DIN).filter((sent) => sent.data[0] === 0x90 || sent.data[0] === 0x80)
    expect(notes.map((sent) => sent.data[0])).toEqual([0x90, 0x80, 0x90, 0x80])
    expect(notes[1].at - notes[0].at).toBeGreaterThanOrEqual(0.01 - 1e-9)
    expect(notes[2].at - notes[1].at).toBeGreaterThanOrEqual(0.01 - 1e-9)
  })

  it('plays once for a Start that arrives on two ports within a millisecond', async () => {
    const s = await startMidi({ bpm: 120, clockSource: 'follow', clockOut: false })
    s.runTo(0.1)
    // Every store write while playing: a second play() writes `playing` again.
    let writes = 0
    s.store.useStore.subscribe((state) => void (state.playing && writes++))
    s.input([0xfa])
    expect(s.store.get().playing).toBe(true)
    const afterFirst = writes
    s.runTo(0.1005)
    const beforeSecond = writes
    s.input([0xfa], 'in:MIDIIN2 (MPK mini IV)#0')
    expect(afterFirst).toBeGreaterThan(0)
    expect(writes).toBe(beforeSecond)
  })

  it('forgets where a followed Stop left the transport when the app stops it', async () => {
    const s = await startMidi({ bpm: 120, clockSource: 'follow' })
    s.runTo(0.1)
    s.input([0xf2, 16, 0])
    s.performer.play()
    s.runTo(0.3)
    s.performer.stop()
    s.input([0xfb])
    s.runTo(0.38)
    expect(s.performer.positionBeats()).toBeCloseTo(0, 2)
  })
})

describe('key map follow on the stock MPK’s keys (no app setting but the key map)', () => {
  const played = () => engineCalls.filter((call) => call.name === 'noteOn' && call.args[0] === 'keys1').map((call) => call.args[2] as number)
  const ended = () => engineCalls.filter((call) => call.name === 'noteOff' && call.args[0] === 'keys1').map((call) => call.args[1] as number)

  /** Presses and releases each key at `gap` seconds apart from `from`, through the MIDI input like the MPK. */
  const phrase = (s: Awaited<ReturnType<typeof startMidi>>, keys: number[], from: number, gap = 0.2) => {
    keys.forEach((key, i) => {
      s.runTo(from + i * gap)
      s.input([0x90, key, 100])
      s.runTo(from + i * gap + gap / 2)
      s.input([0x80, key, 0])
    })
  }

  it('plays the hand’s phrase in the scale, again the same after a pause, and ends every note it starts', async () => {
    const s = await startMidi({ keyMap: 'follow', key: 0, scale: 'Maj' })
    const keys = [60, 61, 62, 63, 70, 55, 55, 48]
    phrase(s, keys, 0.1)
    const first = played()
    expect(first.slice(0, 4)).toEqual([60, 62, 64, 65])
    phrase(s, keys, 3)
    expect(played()).toEqual([...first, ...first])
    expect(ended().sort()).toEqual(played().sort())
  })

  it('keeps a phrase going when the next key comes within a second', async () => {
    const s = await startMidi({ keyMap: 'follow', key: 0, scale: 'Maj' })
    phrase(s, [60, 61], 0.1)
    phrase(s, [62], 0.9)
    expect(played()).toEqual([60, 62, 64])
  })

  it('keeps a phrase going while a key is held, however long since the last one went up', async () => {
    const s = await startMidi({ keyMap: 'follow', key: 0, scale: 'Maj' })
    phrase(s, [60], 0.1)
    s.input([0x90, 61, 100])
    s.runTo(2.5)
    phrase(s, [64], 2.5)
    s.input([0x80, 61, 0])
    expect(played()).toEqual([60, 62, 65])
    expect(ended().sort()).toEqual(played().sort())
  })

  it('follows keys sent at the MPK’s octave +1 without being told the octave', async () => {
    // 73 is past the top key at octave 0, so the keys are at +1: 73 is key 13 there, a step above the root's octave.
    const s = await startMidi({ keyMap: 'follow', key: 0, scale: 'Maj' })
    phrase(s, [73, 74, 75, 76], 0.1)
    expect(played()).toEqual([74, 76, 77, 79])
    expect(s.store.get().octave).toBe(1)
  })

  it('leaves the MPK’s keys as sent under the other key maps, as before', async () => {
    const s = await startMidi({ keyMap: 'white', key: 2, scale: 'Dor' })
    s.store.set({ scaleOn: true })
    phrase(s, [60, 61, 63], 0.1)
    expect(played()).toEqual([60, 61, 63])
  })

  it('reads keys played at the MPK’s octave +1 from the octave they were played in', async () => {
    const s = await startMidi({ keyMap: 'follow', key: 0, scale: 'Maj' })
    s.store.set({ octave: 1 })
    phrase(s, [72, 73, 74, 75], 0.1)
    expect(played()).toEqual([72, 74, 76, 77])
  })
})
