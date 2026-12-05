import { afterEach, describe, expect, it, vi } from 'vitest'
import { pluginSound, type PluginParam } from '../core/plugins'

// Every engine call is recorded; Web Audio does not exist here.
const calls: { name: string; args: unknown[] }[] = []
vi.mock('../audio/engine', () => ({
  Engine: class {
    constructor() {
      return new Proxy({}, { get: (_, name) => (...args: unknown[]) => void calls.push({ name: String(name), args }) })
    }
  },
  encodeWav: () => new Uint8Array(),
}))

// The rack talks to the plugin host; here it records what it is asked and lists the parameters a test gives it.
const sent: { channelId: string; id: number; value: number }[] = []
const lists = new Map<string, { program: string | null; params: PluginParam[] }>()
let rackArgs: unknown[] = []
vi.mock('../audio/pluginRack', () => ({
  PluginRack: class {
    constructor(...args: unknown[]) {
      rackArgs = args
    }
    sync() {}
    tempo() {}
    reopen() {}
    editor() {}
    captureStates() {
      return Promise.resolve()
    }
    param(channelId: string, id: number, value: number) {
      sent.push({ channelId, id, value })
    }
    paramsOf(channelId: string) {
      return lists.get(channelId) ?? null
    }
  },
}))

const PIANO = pluginSound('A77EA27C1F184322BBD2AD9373A2B7A0')

let nextId = 100
const param = (title: string, over: Partial<PluginParam> = {}): PluginParam => ({
  id: nextId++, title, shortTitle: '', units: '', steps: 0, default: 0.5, value: 0.5, text: '50',
  automate: true, hidden: false, readOnly: false, program: false, list: false, bypass: false, ...over,
})

async function start() {
  vi.resetModules()
  vi.useFakeTimers()
  calls.length = 0
  sent.length = 0
  lists.clear()
  rackArgs = []
  const items = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value), removeItem: (key: string) => void items.delete(key) })
  const page = { addEventListener: () => undefined, visibilityState: 'visible', querySelectorAll: () => [], querySelector: () => null, compas: { plugins: {} } }
  vi.stubGlobal('window', page)
  vi.stubGlobal('document', page)
  vi.stubGlobal('AudioContext', class {
    state = 'running'
    currentTime = 0
  })
  const store = await import('./store')
  const performer = await import('./performer')
  store.set({ lang: 'en' })
  performer.audio()
  /** The rack reports that a channel's list changed; the store hears of it after the throttle. */
  const report = (channelId: string, list: { program: string | null; params: PluginParam[] } | null) => {
    if (list) lists.set(channelId, list)
    else lists.delete(channelId)
    ;(rackArgs[7] as (channelId: string) => void)(channelId)
    vi.advanceTimersByTime(60)
  }
  const onPlugin = (params: PluginParam[], program: string | null = null) => {
    store.set({ tracks: store.get().tracks.map((track) => (track.id === 'keys1' ? { ...track, sound: PIANO } : track)), armed: 'keys1' })
    report('keys1', { program, params })
  }
  const keys1 = () => store.get().tracks.find((track) => track.id === 'keys1')!
  return { store, performer, report, onPlugin, keys1 }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('knobs on a layer playing a plugin', () => {
  it('turn the plugin’s first editable parameters and leave the layer’s own knob values alone', async () => {
    const { store, performer, onPlugin, keys1 } = await start()
    const cutoff = param('Cutoff', { value: 0.2, text: '200 Hz' })
    onPlugin([param('Program', { program: true }), cutoff, param('Resonance')], 'Bright Piano')
    const before = keys1().knobs
    performer.setKnob(0, 0.6)
    expect(sent).toEqual([{ channelId: 'keys1', id: cutoff.id, value: 0.6 }])
    expect(keys1().knobs).toEqual(before)
    expect(store.knobValue(store.get(), 0)).toBeCloseTo(0.6)
    expect(store.get().lcd).toEqual({ big: '200 Hz', sub: 'Layer 1 · Cutoff', label: 'Cutoff' })
    expect(store.get().pluginParams.keys1.program).toBe('Bright Piano')
  })

  it('shows the plugin’s text for the new value once the plugin sends it', async () => {
    const { store, performer, report, onPlugin } = await start()
    const cutoff = param('Cutoff', { value: 0.2, text: '200 Hz' })
    onPlugin([cutoff])
    performer.setKnob(0, 0.6)
    report('keys1', { program: null, params: [{ ...cutoff, value: 0.6, text: '1.2 kHz' }] })
    expect(store.get().lcd).toEqual({ big: '1.2 kHz', sub: 'Layer 1 · Cutoff', label: 'Cutoff' })
  })

  it('moves a stepped parameter one step after enough small turns, never sticking between steps', async () => {
    const { performer, onPlugin } = await start()
    const octave = param('Octave', { steps: 2, value: 0, default: 0.5 })
    onPlugin([octave])
    for (let turn = 0; turn < 3; turn++) performer.setKnob(0, performer.knobPosition(0) + 0.1)
    expect(sent).toEqual([{ channelId: 'keys1', id: octave.id, value: 0.5 }])
    for (let turn = 0; turn < 5; turn++) performer.setKnob(0, performer.knobPosition(0) + 0.1)
    expect(sent.map((item) => item.value)).toEqual([0.5, 1])
  })

  it('puts the plugin’s own default back on reset', async () => {
    const { performer, onPlugin } = await start()
    const decay = param('Decay', { value: 0.9, default: 0.3 })
    onPlugin([decay])
    performer.resetKnob(0)
    expect(sent).toEqual([{ channelId: 'keys1', id: decay.id, value: 0.3 }])
  })

  it('keeps the layer volume knob on the layer', async () => {
    const { performer, onPlugin, keys1 } = await start()
    onPlugin([param('A'), param('B'), param('C'), param('D'), param('E'), param('F'), param('G'), param('H')])
    performer.setKnob(6, 0.4)
    expect(keys1().knobs![6]).toBe(0.4)
    expect(sent).toEqual([])
  })

  it('leave Reverb on the app’s send when the plugin has no reverb, and turn the send off when it has one', async () => {
    const { performer, onPlugin, keys1 } = await start()
    const lastSends = () => calls.filter((call) => call.name === 'setSends' && call.args[0] === 'keys1').at(-1)!.args
    onPlugin([param('Cutoff')])
    performer.setKnob(4, 0.5)
    expect(keys1().knobs![4]).toBe(0.5)
    expect(lastSends()[1]).toBeCloseTo(0.45)
    const room = param('Room Size', { value: 0.1 })
    onPlugin([param('Cutoff'), room])
    expect(lastSends()[1]).toBe(0)
    performer.setKnob(4, 0.7)
    expect(sent).toEqual([{ channelId: 'keys1', id: room.id, value: 0.7 }])
    expect(keys1().knobs![4]).toBe(0.5)
    expect(lastSends()[1]).toBe(0)
  })

  it('go back to the layer once the plugin is gone', async () => {
    const { store, performer, report, onPlugin, keys1 } = await start()
    onPlugin([param('Cutoff')])
    report('keys1', null)
    expect(store.get().pluginParams.keys1).toBeUndefined()
    performer.setKnob(0, 0.3)
    expect(keys1().knobs![0]).toBe(0.3)
    expect(sent).toEqual([])
  })

  it('writes the store at most once per throttle however many values the plugin sends', async () => {
    const { store, onPlugin } = await start()
    const cutoff = param('Cutoff')
    onPlugin([cutoff])
    let writes = 0
    const stop = store.useStore.subscribe((state, previous) => void (state.pluginParams !== previous.pluginParams && writes++))
    for (let value = 0; value < 60; value++) {
      lists.set('keys1', { program: null, params: [{ ...cutoff, value: value / 60, text: String(value) }] })
      ;(rackArgs[7] as (channelId: string) => void)('keys1')
    }
    vi.advanceTimersByTime(60)
    stop()
    expect(writes).toBe(1)
    expect(store.get().pluginParams.keys1.knobs[0]?.text).toBe('59')
  })
})

describe('knobs in Groove on a synth track playing a plugin', () => {
  it('turn that track’s plugin and name the track on the screen', async () => {
    const { store, performer, report } = await start()
    const index = store.grooveSynthIndex(store.get())
    const track = store.get().groove.tracks[index]
    const knobs = store.get().groove.parts.map((part) => part.knobs[index])
    store.set({ view: 'groove', grooveTrack: index, groove: { ...store.get().groove, tracks: store.get().groove.tracks.map((t, i) => (i === index ? { ...t, sound: PIANO } : t)) } })
    const cutoff = param('Cutoff', { text: '1 kHz' })
    report(`groove:${track.id}`, { program: null, params: [cutoff] })
    performer.setKnob(0, 0.8)
    expect(sent).toEqual([{ channelId: `groove:${track.id}`, id: cutoff.id, value: 0.8 }])
    expect(store.get().lcd.sub).toBe(`${performer.grooveTrackName(store.get(), index)} · Cutoff`)
    expect(store.get().groove.parts.map((part) => part.knobs[index])).toEqual(knobs)
  })
})

describe('knobs on a layer playing the app’s own sound', () => {
  it('keep setting and resetting the layer’s own values', async () => {
    const { store, performer, keys1 } = await start()
    performer.setKnob(0, 0.3)
    expect(keys1().knobs![0]).toBe(0.3)
    expect(store.knobValue(store.get(), 0)).toBe(0.3)
    expect(store.get().lcd).toEqual({ big: '30%', sub: 'Layer 1 · Tone' })
    performer.resetKnob(0)
    expect(keys1().knobs![0]).toBe(store.DEFAULT_KNOBS[0])
    expect(sent).toEqual([])
  })
})
