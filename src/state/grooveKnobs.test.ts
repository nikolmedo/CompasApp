import { afterEach, describe, expect, it, vi } from 'vitest'
import { kitById, recommendedKnobs } from '../audio/sounds'
import { newGroove } from '../core/groove'

/** The audio clock the performer reads: tests move it to let the scheduler look ahead. */
const clock = { now: 0 }

/** Every engine call made, so the mix each Groove channel gets can be read back. */
const calls: { name: string; args: unknown[] }[] = []

// Web Audio does not exist here: the engine only records what it was asked to do.
vi.mock('../audio/engine', () => ({
  Engine: class {
    constructor() {
      return new Proxy({}, { get: (_, name) => (...args: unknown[]) => void calls.push({ name: String(name), args }) })
    }
  },
  encodeWav: () => new Uint8Array(),
}))

/** A fresh store and performer on a save (empty by default), in the Groove view, with the engine started. */
async function start(save?: object) {
  vi.resetModules()
  vi.useFakeTimers()
  calls.length = 0
  clock.now = 0
  const items = new Map<string, string>(save ? [['compas.v1', JSON.stringify(save)]] : [])
  vi.stubGlobal('localStorage', { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value), removeItem: (key: string) => void items.delete(key) })
  const page = { addEventListener: () => undefined, visibilityState: 'visible', querySelectorAll: () => [] }
  vi.stubGlobal('window', page)
  vi.stubGlobal('document', page)
  vi.stubGlobal('AudioContext', class { get currentTime() { return clock.now } state = 'running' })
  const store = await import('./store')
  const performer = await import('./performer')
  store.set({ view: 'groove' })
  performer.audio()
  return { store, performer }
}

type Started = Awaited<ReturnType<typeof start>>
const VOLUME = 6
const PADS_VOLUME = 7
const drums = (s: Started) => s.store.get().groove.tracks.flatMap((track, index) => (track.kind === 'drums' ? [index] : []))
const synths = (s: Started) => s.store.get().groove.tracks.flatMap((track, index) => (track.kind === 'synth' ? [index] : []))
const shown = (s: Started) => [0, 1, 2, 3, 4, 5, 6].map((index) => s.store.knobValue(s.store.get(), index))
/** The last volume the engine was given for a channel. */
const volumeOf = (channel: string) => calls.filter((call) => call.name === 'setVolume' && call.args[0] === channel).at(-1)?.args[1]
const drumHits = () => calls.filter((call) => call.name === 'drum').map((call) => ({ channel: call.args[0], velocity: call.args[3] }))
const sendsOf = (channel: string) => calls.filter((call) => call.name === 'setSends' && call.args[0] === channel).at(-1)?.args.slice(1)

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('Groove knobs belong to the selected track, drum tracks included', () => {
  it('gives each drum track its own volume, apart from the other tracks and the loop', async () => {
    const s = await start()
    const [kick, snare] = drums(s)
    const loopPads = s.store.get().knobs[PADS_VOLUME]
    s.performer.selectGrooveTrack(kick)
    s.performer.setKnob(VOLUME, 0.3)
    expect(s.store.knobValue(s.store.get(), VOLUME)).toBe(0.3)
    s.performer.selectGrooveTrack(snare)
    expect(s.store.knobValue(s.store.get(), VOLUME)).toBe(0.8)
    expect(s.store.get().knobs[PADS_VOLUME]).toBe(loopPads)
    const kickId = s.store.get().groove.tracks[kick].id
    const snareId = s.store.get().groove.tracks[snare].id
    expect(volumeOf(`groove:${kickId}`)).toBeCloseTo(0.3 * 1.1)
    expect(volumeOf(`groove:${snareId}`)).toBeCloseTo(0.8 * 1.1)
  })

  it('starts a drum track on neutral knobs with its kit’s reverb, and the reset puts them back', async () => {
    const s = await start()
    const [kick] = drums(s)
    s.performer.selectGrooveTrack(kick)
    const defaults = [0.5, 0, 0, 0.5, (kitById('808').reverb * 0.35) / 0.9, 0, 0.8]
    shown(s).forEach((value, index) => expect(value).toBeCloseTo(defaults[index]))
    const id = s.store.get().groove.tracks[kick].id
    expect(sendsOf(`groove:${id}`)?.[0]).toBeCloseTo(kitById('808').reverb * 0.35)
    s.performer.setKnob(4, 0.9)
    s.performer.setKnob(0, 0.1)
    expect(sendsOf(`groove:${id}`)?.[0]).toBeCloseTo(0.9 * 0.9)
    s.performer.resetKnob(4)
    s.performer.resetKnob(0)
    shown(s).forEach((value, index) => expect(value).toBeCloseTo(defaults[index]))
  })

  it('moves the drum tracks’ reverb to the new kit’s when the kit changes', async () => {
    const s = await start()
    const [kick] = drums(s)
    s.performer.selectGrooveTrack(kick)
    s.performer.setGrooveKit('fx')
    expect(s.store.knobValue(s.store.get(), 4)).toBeCloseTo((kitById('fx').reverb * 0.35) / 0.9)
  })

  it('turns the selected track’s volume with the pad volume knob in Groove, never the loop’s pads', async () => {
    const s = await start()
    const [, snare] = drums(s)
    const loopPads = s.store.get().knobs[PADS_VOLUME]
    s.performer.selectGrooveTrack(snare)
    s.performer.setKnob(PADS_VOLUME, 0.2)
    expect(s.store.knobValue(s.store.get(), VOLUME)).toBe(0.2)
    expect(s.store.knobValue(s.store.get(), PADS_VOLUME)).toBe(0.2)
    expect(s.store.get().knobs[PADS_VOLUME]).toBe(loopPads)
  })

  it('shows a synth track without knobs of its own its sound’s settings, not the loop’s knobs', async () => {
    const s = await start()
    const [first] = synths(s)
    const track = s.store.get().groove.tracks[first]
    s.store.set({ knobs: [0.9, 0.9, 0.9, 0.9, 0.9, 0.9, 0.1, 0.1], groove: { ...s.store.get().groove, tracks: s.store.get().groove.tracks.map((t, i) => (i === first ? { ...t, knobs: undefined } : t)) } })
    s.performer.selectGrooveTrack(first)
    expect(shown(s)).toEqual([...recommendedKnobs(track.sound), 0.8])
  })

  it('keeps the loop’s layers apart: a knob turned in the loop view leaves every Groove track alone', async () => {
    const s = await start()
    const before = s.store.get().groove.parts.map((part) => part.knobs)
    s.store.set({ view: 'play' })
    s.performer.setKnob(VOLUME, 0.1)
    s.performer.setKnob(PADS_VOLUME, 0.1)
    expect(s.store.get().groove.parts.map((part) => part.knobs)).toEqual(before)
  })

  it('plays each drum track on its own channel, and a plugin kit on its one channel with the track’s volume in the velocity', async () => {
    const s = await start()
    const [kick] = drums(s)
    const id = s.store.get().groove.tracks[kick].id
    s.performer.selectGrooveTrack(kick)
    s.performer.setGrooveDrumPad(kick, 3)
    expect(drumHits().at(-1)).toEqual({ channel: `groove:${id}`, velocity: 0.8 })
    s.performer.setKnob(VOLUME, 0.4)
    s.performer.setGrooveKit('vst3:0123456789ABCDEF0123456789ABCDEF')
    s.performer.setGrooveDrumPad(kick, 5)
    expect(drumHits().at(-1)?.channel).toBe('groove:drums')
    expect(drumHits().at(-1)?.velocity).toBeCloseTo(0.4)
  })

  it('opens a song saved before drum tracks had knobs at the pad volume it had', async () => {
    const s = await start({ knobs: [0.5, 0, 0, 0.5, 0.2, 0, 0.8, 0.4], groove: newGroove(['epiano', 'subbass', 'pluck']) })
    for (const index of drums(s)) {
      s.performer.selectGrooveTrack(index)
      expect(s.store.knobValue(s.store.get(), VOLUME)).toBe(0.4)
    }
    expect(s.store.get().knobs[PADS_VOLUME]).toBe(0.4)
  })
})

describe('Groove knobs belong to the part being edited', () => {
  /** A song of two parts, A then B, with the first synth track at 0.9 in A and 0.2 in B, editing A. */
  async function twoParts() {
    const s = await start()
    const [synth] = synths(s)
    s.performer.selectGrooveTrack(synth)
    s.performer.setKnob(VOLUME, 0.9)
    s.performer.addGroovePart(false)
    s.performer.setKnob(VOLUME, 0.2)
    s.performer.selectGroovePart(0)
    return { s, synth, channel: `groove:${s.store.get().groove.tracks[synth].id}` }
  }

  it('starts a new part on the current part’s knobs, then keeps each part’s own', async () => {
    const { s, synth, channel } = await twoParts()
    const groove = s.store.get().groove
    expect(groove.parts.map((part) => part.knobs[synth]?.[VOLUME])).toEqual([0.9, 0.2])
    expect(groove.parts[1].knobs[synth]?.slice(0, VOLUME)).toEqual(groove.parts[0].knobs[synth]?.slice(0, VOLUME))
    expect(s.store.knobValue(s.store.get(), VOLUME)).toBe(0.9)
    expect(volumeOf(channel)).toBe(0.9)
    s.performer.selectGroovePart(1)
    expect(s.store.knobValue(s.store.get(), VOLUME)).toBe(0.2)
    expect(volumeOf(channel)).toBe(0.2)
  })

  it('syncs the picked track’s knobs, or every track’s, to the other parts, as one undo step', async () => {
    const { s, synth } = await twoParts()
    const [kick] = drums(s)
    s.performer.selectGrooveTrack(kick)
    s.performer.setKnob(VOLUME, 0.5)
    s.performer.selectGrooveTrack(synth)
    s.performer.syncGrooveKnobs('track')
    const parts = () => s.store.get().groove.parts
    expect(parts().map((part) => part.knobs[synth]?.[VOLUME])).toEqual([0.9, 0.9])
    expect(parts().map((part) => part.knobs[kick]?.[VOLUME])).toEqual([0.5, 0.8])
    s.performer.syncGrooveKnobs('all')
    expect(parts().map((part) => part.knobs[kick]?.[VOLUME])).toEqual([0.5, 0.5])
    s.performer.undo()
    expect(parts().map((part) => part.knobs[kick]?.[VOLUME])).toEqual([0.5, 0.8])
  })

  it('gives a new sound’s recommended knobs to every part, each keeping its own volume', async () => {
    const { s, synth } = await twoParts()
    s.performer.selectGrooveSound(synth, 'pluck')
    for (const [part, volume] of [[0, 0.9], [1, 0.2]]) expect(s.store.get().groove.parts[part].knobs[synth]).toEqual([...recommendedKnobs('pluck'), volume])
  })

  it('moves the mix to each part’s knobs where Song mode reaches that part, and back to the edited part on Stop', async () => {
    const { s, channel } = await twoParts()
    s.store.set({ bpm: 120, grooveMode: 'song' })
    s.performer.play()
    // Part A is 16 sixteenths: 2 s at 120 BPM. Let the scheduler look past its end.
    for (; clock.now < 2.05; clock.now += 0.025) vi.advanceTimersByTime(25)
    const volumes = calls.filter((call) => call.name === 'setVolume' && call.args[0] === channel && call.args[2] !== undefined && (call.args[2] as number) > 0)
    const atB = volumes.find((call) => call.args[1] === 0.2)
    expect(atB).toBeDefined()
    // A little before B starts, so its first hit is already at B's level.
    expect(atB!.args[2] as number).toBeGreaterThan(1.95)
    expect(atB!.args[2] as number).toBeLessThan(2.1)
    s.performer.stop()
    expect(calls.some((call) => call.name === 'cancelMix' && call.args[0] === channel)).toBe(true)
    expect(volumeOf(channel)).toBe(0.9)
  })

  it('finds the part under the playhead again after Song mode is left and taken back while playing', async () => {
    const { s, channel } = await twoParts()
    s.store.set({ bpm: 120, grooveMode: 'song' })
    s.performer.play()
    for (; clock.now < 2.3; clock.now += 0.025) vi.advanceTimersByTime(25)
    s.performer.setGrooveMode('part')
    for (; clock.now < 4.3; clock.now += 0.025) vi.advanceTimersByTime(25)
    calls.length = 0
    s.performer.setGrooveMode('song')
    clock.now += 0.025
    vi.advanceTimersByTime(25)
    // The song is back in A (B played from 2 s to 4 s): A's volume, not the B it left Song mode on.
    expect(volumeOf(channel)).toBe(0.9)
  })

  it('opens a saved song whose knobs were on its tracks with them in every part', async () => {
    const groove = JSON.parse(JSON.stringify(newGroove(['epiano', 'subbass', 'pluck'])))
    groove.parts.push({ ...groove.parts[0], name: 'B' })
    groove.song.push({ part: 1, repeats: 1 })
    for (const part of groove.parts) delete part.knobs
    groove.tracks[4].knobs = [0.5, 0, 0, 0.5, 0.2, 0, 0.3]
    const s = await start({ groove })
    expect(s.store.get().groove.parts.map((part) => part.knobs[4])).toEqual([groove.tracks[4].knobs, groove.tracks[4].knobs])
    expect(s.store.get().groove.parts.every((part) => part.knobs[0]?.length === 7)).toBe(true)
  })
})
