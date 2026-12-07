import { afterEach, describe, expect, it, vi } from 'vitest'
import { writeAutomation } from '../core/automation'
import { setStepNotes, type Groove } from '../core/groove'

/** The audio clock the performer reads: tests move it to let the scheduler look ahead. */
const clock = { now: 0 }

/** Every engine call made, in order, so the mix each Groove channel gets can be read back. */
const calls: { name: string; args: unknown[] }[] = []

// Web Audio does not exist here: the engine only records what it was asked to do.
// No recordings to fetch here: the export waits on nothing.
vi.mock('../audio/samples', async (original) => ({ ...(await original<typeof import('../audio/samples')>()), loadBanks: () => Promise.resolve([]) }))

vi.mock('../audio/engine', () => ({
  Engine: class {
    constructor() {
      return new Proxy({}, { get: (_, name) => (...args: unknown[]) => void calls.push({ name: String(name), args }) })
    }
  },
  encodeWav: () => new Uint8Array(),
}))

/** A fresh store and performer, in the Groove view at 120 BPM (a sixteenth is 0.125 s), on the first synth track. */
async function start(navigatorStub?: object) {
  vi.resetModules()
  vi.useFakeTimers()
  calls.length = 0
  clock.now = 0
  const items = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value), removeItem: (key: string) => void items.delete(key) })
  const page = { addEventListener: () => undefined, visibilityState: 'visible', querySelectorAll: () => [] }
  vi.stubGlobal('window', page)
  vi.stubGlobal('document', page)
  vi.stubGlobal('performance', { now: () => clock.now * 1000 })
  if (navigatorStub) vi.stubGlobal('navigator', navigatorStub)
  vi.stubGlobal('AudioContext', class { get currentTime() { return clock.now } state = 'running' })
  const store = await import('./store')
  const performer = await import('./performer')
  store.set({ view: 'groove', bpm: 120 })
  performer.audio()
  const synth = store.get().groove.tracks.findIndex((track) => track.kind === 'synth')
  performer.selectGrooveTrack(synth)
  return { store, performer, synth, channel: `groove:${store.get().groove.tracks[synth].id}` }
}

type Started = Awaited<ReturnType<typeof start>>
const TONE = 0
const REVERB = 4
const VOLUME = 6
/** Playback starts this long after Play (`START_LEAD`). */
const LEAD = 0.08
const SIXTEENTH = 0.125
/** The audio time of an absolute sixteenth since Play. */
const timeOf = (sixteenth: number) => LEAD + sixteenth * SIXTEENTH

/** Lets the scheduler run until the audio clock reaches `time`. */
function runTo(time: number) {
  for (; clock.now < time - 1e-9; clock.now += 0.025) vi.advanceTimersByTime(25)
  clock.now = time
  vi.advanceTimersByTime(25)
}

const lane = (s: Started, knob = VOLUME, part = 0) => s.store.get().groove.parts[part].automation?.[s.store.get().groove.tracks[s.synth].id]?.[knob]
const baseVolume = (s: Started, part = 0) => s.store.get().groove.parts[part].knobs[s.synth]?.[VOLUME]
const volumes = (channel: string) => calls.filter((call) => call.name === 'setVolume' && call.args[0] === channel)
const volumeOf = (channel: string) => volumes(channel).at(-1)?.args[1]
const edit = (s: Started, change: (groove: Groove) => Groove) => s.store.set({ groove: change(s.store.get().groove) })

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('recording knob automation in Groove', () => {
  it('writes a turn into the lane, not the part’s knob, while Automation is on; off, the knob itself', async () => {
    const s = await start()
    s.performer.play()
    s.performer.toggleRecord()
    s.performer.toggleGrooveAutomation()
    expect(s.store.get().grooveAutomation).toBe(true)
    runTo(timeOf(4))
    s.performer.setKnob(VOLUME, 0.3)
    expect(lane(s)).toEqual([[4, 0.3]])
    expect(baseVolume(s)).toBe(0.8)
    // The knob shows, and sounds at, what the hand set.
    expect(s.store.knobValue(s.store.get(), VOLUME)).toBe(0.3)
    expect(volumeOf(s.channel)).toBe(0.3)
    s.performer.toggleGrooveAutomation()
    s.performer.setKnob(VOLUME, 0.5)
    expect(baseVolume(s)).toBe(0.5)
    expect(lane(s)).toEqual([[4, 0.3]])
  })

  it('does not write while stopped, not recording, or counting in', async () => {
    const s = await start()
    s.performer.toggleGrooveAutomation()
    s.performer.setKnob(VOLUME, 0.4)
    s.performer.toggleRecord()
    runTo(0.5)
    s.performer.setKnob(VOLUME, 0.6)
    expect(lane(s)).toBeUndefined()
    expect(baseVolume(s)).toBe(0.6)
  })

  it('lets relative turns add up from the value being written', async () => {
    const s = await start()
    s.performer.play()
    s.performer.toggleRecord()
    s.performer.toggleGrooveAutomation()
    runTo(timeOf(2))
    s.performer.setKnob(VOLUME, s.performer.knobPosition(VOLUME) - 0.2)
    runTo(timeOf(3))
    s.performer.setKnob(VOLUME, s.performer.knobPosition(VOLUME) - 0.2)
    expect(lane(s)?.map(([at, value]) => [at, Number(value.toFixed(6))])).toEqual([[2, 0.6], [3, 0.4]])
  })

  it('erases what a turn passes over, and the scheduler leaves the lane being written alone', async () => {
    const s = await start()
    edit(s, (g) => [6, 8, 10].reduce((next, at) => writeAutomation(next, s.synth, VOLUME, 0, null, at, 0.9), g))
    s.performer.play()
    s.performer.toggleRecord()
    s.performer.toggleGrooveAutomation()
    runTo(timeOf(5))
    s.performer.setKnob(VOLUME, 0.1)
    calls.length = 0
    runTo(timeOf(9))
    s.performer.setKnob(VOLUME, 0.2)
    expect(lane(s)).toEqual([[5, 0.1], [9, 0.2], [10, 0.9]])
    // The old 0.9 at 6 and 8 was not played over the hand.
    expect(volumes(s.channel).some((call) => call.args[1] === 0.9)).toBe(false)
  })

  it('writes the part playing in Song mode, not the part being edited', async () => {
    const s = await start()
    s.performer.addGroovePart(false)
    s.performer.selectGroovePart(0)
    s.store.set({ grooveMode: 'song' })
    s.performer.play()
    s.performer.toggleRecord()
    s.performer.toggleGrooveAutomation()
    runTo(timeOf(18))
    s.performer.setKnob(VOLUME, 0.2)
    expect(lane(s, VOLUME, 1)).toEqual([[2, 0.2]])
    expect(lane(s, VOLUME, 0)).toBeUndefined()
    expect(s.store.get().groove.part).toBe(0)
  })

  it('keeps a whole take as one undo step and thins it when it ends', async () => {
    const s = await start()
    s.performer.play()
    s.performer.toggleRecord()
    s.performer.toggleGrooveAutomation()
    for (let step = 1; step <= 4; step++) {
      runTo(timeOf(step))
      s.performer.setKnob(VOLUME, step / 10)
    }
    s.performer.toggleRecord()
    // A straight ramp keeps only its ends.
    expect(lane(s)?.map(([at, value]) => [at, Number(value.toFixed(6))])).toEqual([[1, 0.1], [4, 0.4]])
    s.performer.stop()
    s.performer.undo()
    expect(lane(s)).toBeUndefined()
    expect(baseVolume(s)).toBe(0.8)
  })

  it('records a plugin track’s volume, but not a knob on one of the plugin’s parameters', async () => {
    const s = await start()
    const plugin = 'vst3:0123456789ABCDEF0123456789ABCDEF'
    edit(s, (g) => ({ ...g, tracks: g.tracks.map((track, i) => (i === s.synth ? { ...track, sound: plugin } : track)) }))
    const param = { id: 3, title: 'Cutoff', shortTitle: 'Cut', steps: 0, default: 0.5, value: 0.5, text: '' }
    s.store.set({ pluginParams: { [s.channel]: { program: null, knobs: [param, null, null, null, null, null, null, null] } } })
    s.performer.play()
    s.performer.toggleRecord()
    s.performer.toggleGrooveAutomation()
    runTo(timeOf(3))
    s.performer.setKnob(TONE, 0.9)
    s.performer.setKnob(VOLUME, 0.4)
    expect(lane(s, TONE)).toBeUndefined()
    expect(lane(s, VOLUME)).toEqual([[3, 0.4]])
  })
})

describe('playing knob automation in Groove', () => {
  it('moves the volume on the audio clock along the lane, from the first step', async () => {
    const s = await start()
    edit(s, (g) => writeAutomation(writeAutomation(g, s.synth, VOLUME, 0, null, 0, 0.2), s.synth, VOLUME, 0, null, 8, 0.6))
    calls.length = 0
    s.performer.play()
    runTo(timeOf(10))
    const at = (sixteenth: number) => volumes(s.channel).find((call) => Math.abs((call.args[2] as number) - timeOf(sixteenth)) < 1e-6)?.args[1] as number
    expect(at(0)).toBeCloseTo(0.2)
    expect(at(4)).toBeCloseTo(0.4)
    expect(at(8)).toBeCloseTo(0.6)
    // It held after the last point: nothing more was set for this channel after 8.
    expect(volumes(s.channel).filter((call) => (call.args[2] as number) > timeOf(8) + 1e-6)).toEqual([])
  })

  it('sets an automated tone right before each note it shapes', async () => {
    const s = await start()
    edit(s, (g) => {
      let next = setStepNotes(setStepNotes(g, s.synth, 0, [60]), s.synth, 8, [62])
      next = writeAutomation(next, s.synth, TONE, 0, null, 0, 0.1)
      return writeAutomation(next, s.synth, TONE, 0, null, 8, 0.9)
    })
    calls.length = 0
    s.performer.play()
    runTo(timeOf(9))
    const notes = calls.flatMap((call, index) => (call.name === 'playNote' && call.args[0] === s.channel ? [index] : []))
    expect(notes).toHaveLength(2)
    const toneBefore = (index: number) => (calls.slice(0, index).filter((call) => call.name === 'setShape' && call.args[0] === s.channel).at(-1)?.args[1] as { tone: number }).tone
    expect(toneBefore(notes[0])).toBeCloseTo(0.1)
    expect(toneBefore(notes[1])).toBeCloseTo(0.9)
  })

  it('applies the lane when the mix is refreshed while playing, and the base once stopped', async () => {
    const s = await start()
    edit(s, (g) => writeAutomation(g, s.synth, VOLUME, 0, null, 0, 0.3))
    s.performer.play()
    runTo(timeOf(3))
    calls.length = 0
    s.performer.refreshMix()
    expect(volumeOf(s.channel)).toBe(0.3)
    s.performer.stop()
    expect(calls.some((call) => call.name === 'cancelMix' && call.args[0] === s.channel)).toBe(true)
    expect(volumeOf(s.channel)).toBe(0.8)
  })

  it('puts the base back on Stop in Part mode too', async () => {
    const s = await start()
    edit(s, (g) => writeAutomation(g, s.synth, VOLUME, 0, null, 0, 0.1))
    s.performer.play()
    runTo(timeOf(4))
    expect(volumeOf(s.channel)).toBe(0.1)
    s.performer.stop()
    expect(volumeOf(s.channel)).toBe(0.8)
  })

  it('plays each part’s lanes in Song mode, starting a part at its lane’s first value', async () => {
    const s = await start()
    s.performer.addGroovePart(false)
    edit(s, (g) => writeAutomation(g, s.synth, VOLUME, 1, null, 0, 0.25))
    s.performer.selectGroovePart(0)
    s.store.set({ grooveMode: 'song' })
    calls.length = 0
    s.performer.play()
    runTo(timeOf(17))
    const atB = volumes(s.channel).filter((call) => (call.args[2] as number) > timeOf(15))
    expect(atB.length).toBeGreaterThan(0)
    expect(atB.every((call) => call.args[1] === 0.25)).toBe(true)
  })

  it('clears the selected track’s lanes in the edited part as one undo step, and the mix goes back to the base', async () => {
    const s = await start()
    edit(s, (g) => writeAutomation(g, s.synth, VOLUME, 0, null, 0, 0.1))
    s.performer.play()
    runTo(timeOf(2))
    calls.length = 0
    s.performer.clearGrooveAutomation()
    expect(lane(s)).toBeUndefined()
    expect(calls.some((call) => call.name === 'cancelMix' && call.args[0] === s.channel)).toBe(true)
    expect(volumeOf(s.channel)).toBe(0.8)
    s.performer.undo()
    expect(lane(s)).toEqual([[0, 0.1]])
  })
})

describe('automation when the part changes while playing', () => {
  it('drops the old part’s queued lane values when another part is picked in Part mode', async () => {
    const s = await start()
    s.performer.addGroovePart(false)
    s.performer.selectGroovePart(0)
    edit(s, (g) => writeAutomation(writeAutomation(g, s.synth, VOLUME, 0, null, 0, 0.1), s.synth, VOLUME, 0, null, 8, 0.9))
    s.performer.play()
    runTo(timeOf(3))
    calls.length = 0
    s.performer.selectGroovePart(1)
    const cancel = calls.findIndex((call) => call.name === 'cancelMix' && call.args[0] === s.channel)
    expect(cancel).toBeGreaterThanOrEqual(0)
    expect(calls.findIndex((call, i) => i > cancel && call.name === 'setVolume' && call.args[0] === s.channel && call.args[1] === baseVolume(s, 1))).toBeGreaterThan(cancel)
  })
})

describe('lane values after a restart or a cancelled mix', () => {
  it('starts a part mid-pass at the value a held lane has there', async () => {
    const s = await start()
    edit(s, (g) => writeAutomation(writeAutomation(g, s.synth, VOLUME, 0, null, 0, 0.2), s.synth, VOLUME, 0, null, 4, 0.7))
    calls.length = 0
    // From step 10, as a followed Continue or Song Position starts it.
    s.performer.play(false, 10 / 4)
    runTo(0.3)
    expect(volumes(s.channel).some((call) => call.args[1] === 0.7)).toBe(true)
  })

  it('queues a lane’s values again after a cancel on its channel', async () => {
    const s = await start()
    edit(s, (g) => writeAutomation(writeAutomation(g, s.synth, VOLUME, 0, null, 0, 0), s.synth, VOLUME, 0, null, 8, 1))
    s.performer.play()
    s.performer.toggleRecord()
    s.performer.toggleGrooveAutomation()
    runTo(timeOf(2))
    calls.length = 0
    // Writing the reverb lane drops everything queued on the channel, the volume ramp too.
    s.performer.setKnob(REVERB, 0.5)
    const cancel = calls.findIndex((call) => call.name === 'cancelMix' && call.args[0] === s.channel)
    expect(cancel).toBeGreaterThanOrEqual(0)
    const again = calls.slice(cancel).find((call) => call.name === 'setVolume' && call.args[0] === s.channel && Math.abs((call.args[2] as number) - timeOf(3)) < 1e-6)
    expect(again?.args[1]).toBeCloseTo(3 / 8)
    expect(lane(s, REVERB)).toEqual([[2, 0.5]])
  })

  it('schedules every grid point of a lane once when the scheduler runs in 0.07-beat steps', async () => {
    const s = await start()
    edit(s, (g) => Array.from({ length: 64 }, (_, i) => i).reduce((next, i) => writeAutomation(next, s.synth, VOLUME, 0, null, i / 4, (i % 2) / 2), g))
    calls.length = 0
    s.performer.play()
    // 0.07 of a beat at 120 BPM.
    for (clock.now = 0; clock.now < timeOf(15); clock.now += 0.035) vi.advanceTimersByTime(25)
    const times = volumes(s.channel).filter((call) => call.args[2] !== undefined).map((call) => Number(((call.args[2] as number) - LEAD).toFixed(6)))
    expect(new Set(times).size).toBe(times.length)
    const grid = Array.from({ length: 15 * 4 }, (_, i) => Number(((i / 4) * SIXTEENTH).toFixed(6)))
    expect(grid.every((time) => times.includes(time))).toBe(true)
  })

  it('puts the base knobs back on a Stop pressed in another view', async () => {
    const s = await start()
    edit(s, (g) => writeAutomation(g, s.synth, VOLUME, 0, null, 0, 0.1))
    s.performer.play()
    runTo(timeOf(4))
    expect(volumeOf(s.channel)).toBe(0.1)
    s.store.set({ view: 'play' })
    runTo(timeOf(6))
    s.performer.stop()
    expect(volumeOf(s.channel)).toBe(0.8)
  })

  it('lets go of the hand’s values when a recording is undone', async () => {
    const s = await start()
    s.performer.play()
    s.performer.toggleRecord()
    s.performer.toggleGrooveAutomation()
    runTo(timeOf(2))
    s.performer.setKnob(VOLUME, 0.3)
    s.performer.undo()
    expect(s.store.get().grooveLive).toEqual({})
    expect(s.store.knobValue(s.store.get(), VOLUME)).toBe(0.8)
  })
})

describe('the Groove WAV', () => {
  it('renders the lanes as they play: volume on the clock, the shape before each note', async () => {
    const s = await start()
    const page = { addEventListener: () => undefined, visibilityState: 'visible', querySelectorAll: () => [], createElement: () => ({ click: () => undefined }) }
    vi.stubGlobal('document', page)
    vi.stubGlobal('URL', { createObjectURL: () => 'blob:', revokeObjectURL: () => undefined })
    vi.stubGlobal('OfflineAudioContext', class { startRendering = () => Promise.resolve({}) })
    edit(s, (g) => {
      let next = setStepNotes(setStepNotes(g, s.synth, 0, [60]), s.synth, 8, [62])
      next = writeAutomation(writeAutomation(next, s.synth, VOLUME, 0, null, 0, 0.2), s.synth, VOLUME, 0, null, 8, 0.6)
      return writeAutomation(writeAutomation(next, s.synth, TONE, 0, null, 0, 0.1), s.synth, TONE, 0, null, 8, 0.9)
    })
    calls.length = 0
    expect(await s.performer.exportGrooveWav('part')).toEqual([])
    // The export starts 0.05 s in; a sixteenth is 0.125 s.
    const at = (sixteenth: number) => volumes(s.channel).find((call) => Math.abs((call.args[2] as number) - (0.05 + sixteenth * SIXTEENTH)) < 1e-6)?.args[1] as number
    expect(at(0)).toBeCloseTo(0.2)
    expect(at(4)).toBeCloseTo(0.4)
    expect(at(8)).toBeCloseTo(0.6)
    const notes = calls.flatMap((call, index) => (call.name === 'playNote' && call.args[0] === s.channel ? [index] : []))
    const toneBefore = (index: number) => (calls.slice(0, index).filter((call) => call.name === 'setShape' && call.args[0] === s.channel).at(-1)?.args[1] as { tone: number }).tone
    expect(notes).toHaveLength(2)
    expect(toneBefore(notes[0])).toBeCloseTo(0.1)
    expect(toneBefore(notes[1])).toBeCloseTo(0.9)
  })
})

describe('what automation leaves as it was', () => {
  it('still ramps the Swell wheel from silence, after the lane’s volume', async () => {
    const s = await start()
    edit(s, (g) => ({ ...writeAutomation(g, s.synth, VOLUME, 0, null, 0, 0.5), tracks: g.tracks.map((t, i) => (i === s.synth ? { ...t, wheel: 'swell' as const } : t)) }))
    s.performer.play()
    runTo(timeOf(2))
    s.store.set({ mod: 1 })
    calls.length = 0
    s.performer.keyDown(60, 0.8, 'ui')
    const swell = calls.findIndex((call) => call.name === 'swell' && call.args[0] === s.channel)
    expect(swell).toBeGreaterThanOrEqual(0)
    expect(calls.slice(0, swell).some((call) => call.name === 'setVolume' && call.args[0] === s.channel && call.args[1] !== 0.5)).toBe(false)
  })

  it('still sends the note offs of a track’s MIDI out on Stop', async () => {
    const sent: number[][] = []
    const output = { id: 'out1', name: 'Loop', type: 'output', state: 'connected', connection: 'open', send: (data: number[]) => void sent.push([...data]) }
    const access = { inputs: new Map(), outputs: new Map([['out1', output]]), sysexEnabled: false, onstatechange: null }
    const s = await start({ language: 'en', requestMIDIAccess: () => Promise.resolve(access) })
    await s.performer.connectMidi()
    edit(s, (g) => {
      const next = writeAutomation(setStepNotes(g, s.synth, 0, [60], 0.8, 16), s.synth, VOLUME, 0, null, 0, 0.5)
      return { ...next, tracks: next.tracks.map((t, i) => (i === s.synth ? { ...t, midiOut: { port: 'Loop', channel: 1, mode: 'external' as const } } : t)) }
    })
    s.performer.play()
    runTo(timeOf(2))
    expect(sent.some((data) => data[0] === 0x90 && data[1] === 60)).toBe(true)
    s.performer.stop()
    expect(sent.some((data) => data[0] === 0x80 && data[1] === 60)).toBe(true)
  })
})
