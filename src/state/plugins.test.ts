import { afterEach, describe, expect, it, vi } from 'vitest'
import { pluginSound } from '../core/plugins'

vi.mock('../audio/engine', () => ({
  Engine: class {
    constructor() {
      return new Proxy({}, { get: () => () => undefined })
    }
  },
  encodeWav: () => new Uint8Array(),
}))

const DRUMS = pluginSound('0123456789ABCDEF0123456789ABCDEF')
const PIANO = pluginSound('A77EA27C1F184322BBD2AD9373A2B7A0')

async function start() {
  vi.resetModules()
  const items = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value), removeItem: (key: string) => void items.delete(key) })
  const page = { addEventListener: () => undefined, visibilityState: 'visible' }
  vi.stubGlobal('window', page)
  vi.stubGlobal('document', page)
  const store = await import('./store')
  const plugins = await import('./plugins')
  const performer = await import('./performer')
  return { store, plugins, performer, items }
}

afterEach(() => vi.unstubAllGlobals())

describe('pluginChannels', () => {
  it('opens a channel for the drums layer and the Groove kit when they play a plugin', async () => {
    const { store, plugins } = await start()
    const state = store.get()
    const tracks = state.tracks.map((track) => (track.kind === 'drums' ? { ...track, sound: DRUMS } : track.id === 'keys1' ? { ...track, sound: PIANO } : track))
    const channels = plugins.pluginChannels({ tracks, groove: { ...state.groove, kit: DRUMS } })
    expect(channels.get('drums')).toBe(DRUMS)
    expect(channels.get('keys1')).toBe(PIANO)
    expect(channels.get('groove:drums')).toBe(DRUMS)
  })

  it('leaves the app kits to the app', async () => {
    const { store, plugins } = await start()
    const channels = plugins.pluginChannels(store.get())
    expect(channels.has('drums')).toBe(false)
    expect(channels.has('groove:drums')).toBe(false)
  })
})

describe('opening plugins at start', () => {
  const contexts: unknown[] = []
  const withAudio = async () => {
    contexts.length = 0
    const app = await start()
    vi.stubGlobal('AudioContext', class {
      state = 'running'
      constructor() {
        contexts.push(this)
      }
    })
    return app
  }

  it('starts the audio, and with it the plugin rack, once the host has listed its plugins and a layer plays one', async () => {
    const { store } = await withAudio()
    store.set({ tracks: store.get().tracks.map((track) => (track.id === 'keys1' ? { ...track, sound: PIANO } : track)) })
    expect(contexts).toHaveLength(0)
    store.set({ pluginScan: 'ready' })
    expect(contexts).toHaveLength(1)
  })

  it('leaves the audio alone when no layer plays a plugin', async () => {
    const { store } = await withAudio()
    store.set({ pluginScan: 'ready' })
    expect(contexts).toHaveLength(0)
  })
})

describe('songs keep each layer’s plugin sound', () => {
  const song = (extra: object) => {
    const tracks = [
      { id: 'drums', kind: 'drums', sound: DRUMS, volume: 0.9, muted: false, notes: [] },
      { id: 'keys1', kind: 'keys', sound: PIANO, volume: 0.8, muted: false, notes: [] },
      { id: 'keys2', kind: 'keys', sound: PIANO, volume: 0.8, muted: false, notes: [] },
    ]
    return new File([JSON.stringify({ format: 'compas-song', version: 1, bpm: 100, bars: 2, tracks, armed: 'keys1', ...extra })], 'song.compas.json')
  }

  it('opens the states a song holds, one per layer, even for two layers on one plugin', async () => {
    const { store, performer } = await start()
    const pluginStates = { drums: { sound: DRUMS, state: 'AAAA' }, keys1: { sound: PIANO, state: 'BBBB' }, keys2: { sound: PIANO, state: 'CCCC' } }
    expect(await performer.openSong(song({ pluginStates }))).toBe(true)
    expect(store.get().pluginStates).toEqual(pluginStates)
  })

  it('drops malformed states, and a song without states leaves none behind', async () => {
    const { store, performer } = await start()
    store.set({ pluginStates: { keys3: { sound: PIANO, state: 'DDDD' } } })
    expect(await performer.openSong(song({ pluginStates: { keys1: { sound: PIANO, state: '!!' }, keys2: { sound: PIANO, state: 'CCCC' } } }))).toBe(true)
    expect(store.get().pluginStates).toEqual({ keys2: { sound: PIANO, state: 'CCCC' } })
    expect(await performer.openSong(song({}))).toBe(true)
    expect(store.get().pluginStates).toEqual({})
  })

  it('writes the states into the song file', async () => {
    const { store, performer } = await start()
    const saved: Blob[] = []
    vi.stubGlobal('URL', { createObjectURL: (blob: Blob) => (saved.push(blob), 'blob:song'), revokeObjectURL: () => undefined })
    vi.stubGlobal('document', { ...globalThis.document, createElement: () => ({ click: () => undefined }) })
    store.set({ pluginStates: { keys1: { sound: PIANO, state: 'BBBB' } } })
    await performer.saveSong()
    expect(JSON.parse(await saved[0].text()).pluginStates).toEqual({ keys1: { sound: PIANO, state: 'BBBB' } })
  })
})
