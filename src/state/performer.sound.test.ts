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
async function start() {
  vi.resetModules()
  const items = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value), removeItem: (key: string) => void items.delete(key) })
  const page = { addEventListener: () => undefined, visibilityState: 'visible' }
  vi.stubGlobal('window', page)
  vi.stubGlobal('document', page)
  const store = await import('./store')
  const performer = await import('./performer')
  return { store, performer }
}

/** What the six sound knobs show on screen. */
const shown = (store: Awaited<ReturnType<typeof start>>['store']) => [0, 1, 2, 3, 4, 5].map((index) => store.knobValue(store.get(), index))

afterEach(() => vi.unstubAllGlobals())

describe('choosing a sound shows its recommended knobs', () => {
  it('arms the layer whose sound was chosen, so the knobs show that sound’s settings', async () => {
    const { store, performer } = await start()
    expect(store.get().armed).toBe('keys1')
    performer.selectSound('keys2', 'pad')
    expect(store.get().armed).toBe('keys2')
    expect(shown(store)).toEqual(recommendedKnobs('pad'))
  })

  it('still replaces a turned knob with the recommended value when the armed layer changes sound, also back to the same sound', async () => {
    const { store, performer } = await start()
    performer.setKnob(4, 0.9)
    expect(shown(store)[4]).toBe(0.9)
    performer.selectSound('keys1', 'pad')
    expect(shown(store)).toEqual(recommendedKnobs('pad'))
    performer.selectSound('keys1', 'epiano')
    expect(shown(store)).toEqual(recommendedKnobs('epiano'))
  })

  it('leaves the armed layer alone when the pads change kit', async () => {
    const { store, performer } = await start()
    const before = shown(store)
    performer.selectSound('drums', 'room')
    expect(store.get().armed).toBe('keys1')
    expect(shown(store)).toEqual(before)
  })

  it('selects the Groove track whose sound was chosen, so the knobs show that sound’s settings', async () => {
    const { store, performer } = await start()
    store.set({ view: 'groove' })
    const synths = store.get().groove.tracks.map((track, index) => (track.kind === 'synth' ? index : -1)).filter((index) => index >= 0)
    const other = synths.find((index) => index !== store.grooveSynthIndex(store.get()))!
    performer.selectGrooveSound(other, 'choiraah')
    expect(store.get().grooveTrack).toBe(other)
    expect(shown(store)).toEqual(recommendedKnobs('choiraah'))
  })
})
