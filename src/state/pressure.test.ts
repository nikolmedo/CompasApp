import { afterEach, describe, expect, it, vi } from 'vitest'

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

async function start() {
  vi.resetModules()
  // The performer flashes pads and runs its scheduler on timers that must not outlive the stubbed page.
  vi.useFakeTimers()
  calls.length = 0
  const items = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value), removeItem: (key: string) => void items.delete(key) })
  const page = { addEventListener: () => undefined, visibilityState: 'visible', querySelectorAll: () => [], querySelector: () => null }
  vi.stubGlobal('window', page)
  vi.stubGlobal('document', page)
  vi.stubGlobal('AudioContext', class {
    state = 'running'
    currentTime = 0
  })
  const store = await import('./store')
  const performer = await import('./performer')
  return { store, performer }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

// From the MPK mini IV with pad 14 (note 49) held, as the app's MIDI monitor showed it: `Pressure ch10 #49 = 65`, then
// 102, 119 and 121. `resolve` turns each into `padPressure` for pad index 13 (tested in core.test.ts).
const PRESSURE = [65, 102, 119, 121]

describe('pressure on a held pad', () => {
  it('reaches the notes of a held chord pad, which stay on until the pad is released', async () => {
    const { store, performer } = await start()
    store.set({ padPlay: 'chords' })
    performer.padDown(13, 0.8)
    const started = calls.filter((call) => call.name === 'noteOn').map((call) => call.args[2])
    expect(started.length).toBeGreaterThan(1)
    for (const value of PRESSURE) performer.padPressure(13, value / 127)
    const pressures = calls.filter((call) => call.name === 'setPressure')
    expect(pressures.map((call) => call.args[2])).toEqual([65 / 127, 102 / 127, 119 / 127, 121 / 127])
    expect(pressures.every((call) => call.args[0] === 'keys1' && JSON.stringify(call.args[1]) === JSON.stringify(started))).toBe(true)
    expect(calls.some((call) => call.name === 'noteOff')).toBe(false)
    performer.padUp(13)
    expect(calls.filter((call) => call.name === 'noteOff').map((call) => call.args[1])).toEqual(started)
  })

  it('leaves pads that are not held alone', async () => {
    const { store, performer } = await start()
    store.set({ padPlay: 'chords' })
    performer.padPressure(13, 100 / 127)
    performer.padPressure(null, 100 / 127)
    expect(calls.some((call) => call.name === 'setPressure')).toBe(false)
  })
})
