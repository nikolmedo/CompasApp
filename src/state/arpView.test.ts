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

/** The audio clock the performer reads: tests move it with the timers. */
const clock = { now: 0 }

async function start() {
  vi.resetModules()
  vi.useFakeTimers()
  calls.length = 0
  clock.now = 0
  const items = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value), removeItem: (key: string) => void items.delete(key) })
  const page = { addEventListener: () => undefined, visibilityState: 'visible', querySelectorAll: () => [], querySelector: () => null }
  vi.stubGlobal('window', page)
  vi.stubGlobal('document', page)
  vi.stubGlobal('AudioContext', class {
    state = 'running'
    get currentTime() { return clock.now }
  })
  const store = await import('./store')
  const performer = await import('./performer')
  return { store, performer }
}

/** Notes the arpeggiator plays while the clock runs this long, in 25 ms scheduler ticks. */
function notesDuring(seconds: number) {
  calls.length = 0
  for (let i = 0; i < seconds * 40; i++) {
    clock.now += 0.025
    vi.advanceTimersByTime(25)
  }
  return calls.filter((call) => call.name === 'playNote').length
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('a latched arpeggio and the views', () => {
  it('ends when Groove opens, whose keys and controls do not use it, and does not come back in Play', async () => {
    const { store, performer } = await start()
    store.set({ view: 'play' })
    performer.setLatch(true)
    performer.setArp(true)
    performer.keyDown(60, 0.8, 'ui')
    performer.keyUp(60, 'ui')
    expect(notesDuring(2)).toBeGreaterThan(2)

    store.set({ view: 'groove' })
    expect(notesDuring(2)).toBe(0)

    store.set({ view: 'play' })
    expect(notesDuring(2)).toBe(0)
    // The setting is the player's: the next key in Play arpeggiates again.
    expect(store.get().arpOn).toBe(true)
    performer.keyDown(60, 0.8, 'ui')
    expect(notesDuring(2)).toBeGreaterThan(2)
  })

  it('goes on in the other views', async () => {
    const { store, performer } = await start()
    store.set({ view: 'play' })
    performer.setLatch(true)
    performer.setArp(true)
    performer.keyDown(60, 0.8, 'ui')
    performer.keyUp(60, 'ui')
    store.set({ view: 'setup' })
    expect(notesDuring(2)).toBeGreaterThan(2)
  })
})
