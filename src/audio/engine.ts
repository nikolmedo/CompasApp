import { midiToFreq } from '../core/theory'
import { instrumentById, kitById, type DrumSpec, type InstrumentSpec } from './sounds'

/** Per-channel sound shaping driven by the knobs. All values are 0-1 with 0.5 neutral where it applies. */
export interface ChannelShape {
  tone: number
  resonance: number
  attack: number
  release: number
}

export const NEUTRAL_SHAPE: ChannelShape = { tone: 0.5, resonance: 0, attack: 0, release: 0.5 }

interface Channel {
  input: GainNode
  reverbSend: GainNode
  delaySend: GainNode
  shape: ChannelShape
}

interface Voice {
  /** Every oscillator to stop on release, including LFO and FM modulator. */
  oscs: OscillatorNode[]
  /** The audible oscillators, in the order of `spec.oscs`. */
  carriers: OscillatorNode[]
  amp: GainNode
  spec: InstrumentSpec
  releaseTime: number
  released: boolean
}

const BEND_RANGE_CENTS = 200
/** Frequency ratios of the six oscillators in a cymbal, as in classic analogue drum machines. */
const METAL_RATIOS = [2, 3, 4.16, 5.43, 6.79, 8.21]

const driveCurves = new Map<number, Float32Array<ArrayBuffer>>()
/** Soft-clipping curve for an overdrive amount of 0-1, built once per amount. */
function driveCurve(amount: number): Float32Array<ArrayBuffer> {
  let curve = driveCurves.get(amount)
  if (!curve) {
    const gain = 1 + amount * 28
    curve = new Float32Array(1024)
    for (let i = 0; i < curve.length; i++) {
      const x = (i / (curve.length - 1)) * 2 - 1
      curve[i] = Math.tanh(x * gain) / Math.tanh(gain)
    }
    driveCurves.set(amount, curve)
  }
  return curve
}

/**
 * All sound is synthesized here, on whichever context it is given: the live
 * AudioContext for playing, an OfflineAudioContext for exporting a loop.
 */
export class Engine {
  readonly analyser: AnalyserNode
  private master: GainNode
  private reverb: GainNode
  private delay: GainNode
  private channels = new Map<string, Channel>()
  private live = new Map<string, Voice>()
  private sustained = new Set<string>()
  private sustainOn = false
  private bendCents = 0
  private vibratoDepth = 0
  private noise: AudioBuffer
  private samples = new Map<number, AudioBuffer>()
  private compressor: DynamicsCompressorNode
  private delayNode: DelayNode
  private groups = new Map<string, Set<AudioScheduledSourceNode>>()

  private trackNode(group: string | undefined, node: AudioScheduledSourceNode) {
    if (!group) return
    let set = this.groups.get(group)
    if (!set) {
      set = new Set()
      this.groups.set(group, set)
    }
    set.add(node)
    node.onended = () => set?.delete(node)
  }

  /** Stops all future/in-flight scheduled audio belonging to `group` (e.g. lesson demos and clicks). */
  cancelGroup(group: string) {
    const set = this.groups.get(group)
    if (!set) return
    for (const node of set) {
      try {
        node.stop()
        node.disconnect()
      } catch {
        // Already stopped or disconnected.
      }
    }
    set.clear()
  }

  constructor(readonly ctx: BaseAudioContext) {
    const compressor = ctx.createDynamicsCompressor()
    // Works as a limiter: a full loop with chords, bass and drums must not clip the output.
    compressor.threshold.value = -16
    compressor.knee.value = 6
    compressor.ratio.value = 14
    compressor.attack.value = 0.003
    compressor.release.value = 0.12
    this.master = ctx.createGain()
    this.master.gain.value = 0.62
    this.analyser = ctx.createAnalyser()
    this.analyser.fftSize = 256
    compressor.connect(this.master)
    this.master.connect(this.analyser)
    this.master.connect(ctx.destination)

    this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate)
    const data = this.noise.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1

    // Reverb: convolution with a generated decaying-noise impulse, so nothing is loaded from disk.
    const convolver = ctx.createConvolver()
    const seconds = 2.2
    const impulse = ctx.createBuffer(2, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate)
    for (let channel = 0; channel < 2; channel++) {
      const samples = impulse.getChannelData(channel)
      for (let i = 0; i < samples.length; i++) samples[i] = (Math.random() * 2 - 1) * (1 - i / samples.length) ** 2.6
    }
    convolver.buffer = impulse
    this.reverb = ctx.createGain()
    this.reverb.gain.value = 0.5
    this.reverb.connect(convolver)
    convolver.connect(compressor)

    const delayNode = ctx.createDelay(2)
    delayNode.delayTime.value = 0.375
    const feedback = ctx.createGain()
    feedback.gain.value = 0.35
    const damp = ctx.createBiquadFilter()
    damp.type = 'lowpass'
    damp.frequency.value = 2600
    this.delay = ctx.createGain()
    this.delay.gain.value = 0.5
    this.delay.connect(delayNode)
    delayNode.connect(damp)
    damp.connect(feedback)
    feedback.connect(delayNode)
    damp.connect(compressor)
    this.compressor = compressor
    this.delayNode = delayNode
  }

  private channel(id: string): Channel {
    let channel = this.channels.get(id)
    if (!channel) {
      const input = this.ctx.createGain()
      const reverbSend = this.ctx.createGain()
      const delaySend = this.ctx.createGain()
      reverbSend.gain.value = 0.15
      delaySend.gain.value = 0
      input.connect(this.compressor)
      input.connect(reverbSend)
      input.connect(delaySend)
      reverbSend.connect(this.reverb)
      delaySend.connect(this.delay)
      channel = { input, reverbSend, delaySend, shape: { ...NEUTRAL_SHAPE } }
      this.channels.set(id, channel)
    }
    return channel
  }

  setVolume(channelId: string, volume: number) {
    this.channel(channelId).input.gain.setTargetAtTime(volume, this.ctx.currentTime, 0.02)
  }

  setShape(channelId: string, shape: Partial<ChannelShape>) {
    Object.assign(this.channel(channelId).shape, shape)
  }

  setSends(channelId: string, reverb: number, delay: number) {
    const channel = this.channel(channelId)
    channel.reverbSend.gain.setTargetAtTime(reverb, this.ctx.currentTime, 0.03)
    channel.delaySend.gain.setTargetAtTime(delay, this.ctx.currentTime, 0.03)
  }

  /** Delay time follows the tempo: a dotted eighth note. */
  setTempo(bpm: number) {
    this.delayNode.delayTime.setTargetAtTime((60 / bpm) * 0.75, this.ctx.currentTime, 0.05)
  }

  setSample(padIndex: number, buffer: AudioBuffer | null) {
    if (buffer) this.samples.set(padIndex, buffer)
    else this.samples.delete(padIndex)
  }

  hasSample = (padIndex: number) => this.samples.has(padIndex)

  private startVoice(channelId: string, spec: InstrumentSpec, note: number, velocity: number, time: number): Voice {
    const { ctx } = this
    const channel = this.channel(channelId)
    const shape = channel.shape
    const frequency = midiToFreq(note + spec.octave * 12)
    const toneScale = 2 ** ((shape.tone - 0.5) * 5)
    const attack = spec.amp.attack + shape.attack * 0.8
    const release = spec.amp.release * 2 ** ((shape.release - 0.5) * 4)

    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.Q.value = spec.filter.q + shape.resonance * 14
    const base = Math.min(18000, spec.filter.cutoff * toneScale)
    const peak = Math.min(18000, base + spec.filter.envAmount * toneScale * (0.4 + 0.6 * velocity))
    filter.frequency.setValueAtTime(peak, time)
    filter.frequency.setTargetAtTime(base, time, spec.filter.decay / 3)

    const amp = ctx.createGain()
    const level = 0.32 * (0.25 + 0.75 * velocity * velocity)
    amp.gain.setValueAtTime(0, time)
    amp.gain.linearRampToValueAtTime(level, time + attack)
    amp.gain.setTargetAtTime(level * spec.amp.sustain, time + attack, spec.amp.decay / 3)
    // Drive sits after the amplitude envelope on purpose: a clipper before it would flatten
    // every note to the same level, while here a harder hit drives the amp harder.
    filter.connect(amp)
    let out: AudioNode = amp
    if (spec.drive) {
      const shaper = ctx.createWaveShaper()
      shaper.curve = driveCurve(spec.drive)
      const trim = ctx.createGain()
      trim.gain.value = 0.32 / (0.32 + spec.drive * 0.5)
      // The clipper needs a hot signal to bite; the trim brings the result back to the mix level.
      const push = ctx.createGain()
      push.gain.value = 2.6
      out.connect(push)
      push.connect(shaper)
      shaper.connect(trim)
      out = trim
    }
    if (spec.cabinet) {
      const low = ctx.createBiquadFilter()
      low.type = 'highpass'
      low.frequency.value = spec.cabinet[0]
      const high = ctx.createBiquadFilter()
      high.type = 'lowpass'
      high.frequency.value = spec.cabinet[1]
      out.connect(low)
      low.connect(high)
      out = high
    }
    out.connect(channel.input)

    const oscs: OscillatorNode[] = []
    const carriers: OscillatorNode[] = []
    let lfoGain: GainNode | undefined
    if (spec.vibrato || this.vibratoDepth > 0) {
      const lfo = ctx.createOscillator()
      lfo.frequency.value = 5.2
      lfoGain = ctx.createGain()
      lfoGain.gain.value = (spec.vibrato ?? 0) + this.vibratoDepth * 40
      lfo.connect(lfoGain)
      lfo.start(time)
      oscs.push(lfo)
    }
    for (const part of spec.oscs) {
      const osc = ctx.createOscillator()
      osc.type = part.type
      const pitch = frequency * 2 ** (part.pitch / 12)
      if (spec.pitchDrop) {
        osc.frequency.setValueAtTime(pitch * 2 ** (spec.pitchDrop[0] / 12), time)
        osc.frequency.exponentialRampToValueAtTime(pitch, time + spec.pitchDrop[1])
      } else {
        osc.frequency.value = pitch
      }
      osc.detune.value = part.detune + this.bendCents
      lfoGain?.connect(osc.detune)
      const gain = ctx.createGain()
      gain.gain.value = part.gain
      osc.connect(gain)
      gain.connect(filter)
      if (spec.fm && part === spec.oscs[0]) {
        const modulator = ctx.createOscillator()
        modulator.frequency.value = frequency * spec.fm.ratio
        const index = ctx.createGain()
        index.gain.setValueAtTime(frequency * spec.fm.index * (0.5 + velocity), time)
        index.gain.setTargetAtTime(frequency * spec.fm.index * 0.1, time, spec.fm.decay)
        modulator.connect(index)
        index.connect(osc.frequency)
        modulator.start(time)
        oscs.push(modulator)
      }
      osc.start(time)
      oscs.push(osc)
      carriers.push(osc)
    }
    return { oscs, carriers, amp, spec, releaseTime: release, released: false }
  }

  private releaseVoice(voice: Voice, time: number) {
    if (voice.released) return
    voice.released = true
    voice.amp.gain.cancelScheduledValues(time)
    voice.amp.gain.setTargetAtTime(0, time, voice.releaseTime / 4)
    for (const osc of voice.oscs) osc.stop(time + voice.releaseTime * 1.5 + 0.1)
  }

  /** Starts a held note (live playing). `key` identifies it for noteOff. */
  noteOn(channelId: string, instrumentId: string, note: number, velocity: number) {
    const key = `${channelId}:${note}`
    const previous = this.live.get(key)
    if (previous) this.releaseVoice(previous, this.ctx.currentTime)
    this.sustained.delete(key)
    this.live.set(key, this.startVoice(channelId, instrumentById(instrumentId), note, velocity, this.ctx.currentTime))
  }

  noteOff(channelId: string, note: number) {
    const key = `${channelId}:${note}`
    if (this.sustainOn) {
      this.sustained.add(key)
      return
    }
    const voice = this.live.get(key)
    if (voice) this.releaseVoice(voice, this.ctx.currentTime)
    this.live.delete(key)
  }

  /** Plays a note of known length at an exact time (loop playback, arpeggiator, demos). */
  playNote(channelId: string, instrumentId: string, note: number, velocity: number, time: number, seconds: number, group?: string) {
    const voice = this.startVoice(channelId, instrumentById(instrumentId), note, velocity, time)
    for (const osc of voice.oscs) this.trackNode(group, osc)
    this.releaseVoice(voice, time + Math.max(0.03, seconds))
  }

  setSustain(on: boolean) {
    this.sustainOn = on
    if (on) return
    for (const key of this.sustained) {
      const voice = this.live.get(key)
      if (voice) this.releaseVoice(voice, this.ctx.currentTime)
      this.live.delete(key)
    }
    this.sustained.clear()
  }

  /** Pitch wheel, -1..1, applied to notes that are sounding now and to new ones. */
  setBend(amount: number) {
    this.bendCents = amount * BEND_RANGE_CENTS
    for (const voice of this.live.values()) {
      voice.carriers.forEach((osc, i) => {
        osc.detune.setTargetAtTime(voice.spec.oscs[i].detune + this.bendCents, this.ctx.currentTime, 0.01)
      })
    }
  }

  /** Mod wheel, 0..1: vibrato depth for notes played from now on. */
  setMod(amount: number) {
    this.vibratoDepth = amount
  }

  allNotesOff() {
    for (const voice of this.live.values()) this.releaseVoice(voice, this.ctx.currentTime)
    this.live.clear()
    this.sustained.clear()
  }

  drum(channelId: string, kitId: string, padIndex: number, velocity: number, time = this.ctx.currentTime, group?: string) {
    const out = this.channel(channelId).input
    const sample = this.samples.get(padIndex)
    if (sample) {
      const source = this.ctx.createBufferSource()
      source.buffer = sample
      const gain = this.ctx.createGain()
      gain.gain.value = velocity
      source.connect(gain)
      gain.connect(out)
      this.trackNode(group, source)
      source.start(time)
      return
    }
    const spec: DrumSpec | undefined = kitById(kitId).pads[padIndex]
    if (!spec) return
    const level = 0.3 + 0.7 * velocity
    if (spec.tone) {
      const [from, to, decay, gain, type = 'sine'] = spec.tone
      const osc = this.ctx.createOscillator()
      const amp = this.ctx.createGain()
      osc.type = type
      osc.frequency.setValueAtTime(from, time)
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), time + decay * 0.6)
      amp.gain.setValueAtTime(gain * level, time)
      amp.gain.exponentialRampToValueAtTime(0.001, time + decay)
      osc.connect(amp)
      amp.connect(out)
      this.trackNode(group, osc)
      osc.start(time)
      osc.stop(time + decay + 0.05)
    }
    if (spec.metal) {
      const [base, highpass, decay, gain] = spec.metal
      const filter = this.ctx.createBiquadFilter()
      filter.type = 'highpass'
      filter.frequency.value = highpass
      const amp = this.ctx.createGain()
      amp.gain.setValueAtTime(gain * level, time)
      amp.gain.exponentialRampToValueAtTime(0.001, time + decay)
      filter.connect(amp)
      amp.connect(out)
      for (const ratio of METAL_RATIOS) {
        const osc = this.ctx.createOscillator()
        osc.type = 'square'
        osc.frequency.value = base * ratio
        osc.connect(filter)
        this.trackNode(group, osc)
        osc.start(time)
        osc.stop(time + decay + 0.05)
      }
    }
    if (spec.noise) {
      const [type, frequency, q, decay, gain] = spec.noise
      for (let burst = 0; burst < (spec.bursts ?? 1); burst++) {
        const start = time + burst * 0.013
        const source = this.ctx.createBufferSource()
        source.buffer = this.noise
        const filter = this.ctx.createBiquadFilter()
        filter.type = type
        filter.frequency.value = frequency
        filter.Q.value = q
        const amp = this.ctx.createGain()
        const length = burst === (spec.bursts ?? 1) - 1 ? decay : 0.02
        amp.gain.setValueAtTime(gain * level, start)
        amp.gain.exponentialRampToValueAtTime(0.001, start + length)
        source.connect(filter)
        filter.connect(amp)
        amp.connect(out)
        this.trackNode(group, source)
        source.start(start, Math.random() * 0.5)
        source.stop(start + length + 0.05)
      }
    }
  }

  /** Metronome click. */
  click(time: number, accent: boolean, group?: string) {
    const osc = this.ctx.createOscillator()
    const amp = this.ctx.createGain()
    osc.frequency.value = accent ? 1760 : 1180
    amp.gain.setValueAtTime(accent ? 0.35 : 0.2, time)
    amp.gain.exponentialRampToValueAtTime(0.001, time + 0.05)
    osc.connect(amp)
    amp.connect(this.master)
    this.trackNode(group, osc)
    osc.start(time)
    osc.stop(time + 0.06)
  }
}

/** 16-bit PCM WAV of a rendered buffer. */
export function encodeWav(buffer: AudioBuffer): Blob {
  const channels = buffer.numberOfChannels
  const frames = buffer.length
  const view = new DataView(new ArrayBuffer(44 + frames * channels * 2))
  const text = (offset: number, value: string) => [...value].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)))
  text(0, 'RIFF')
  view.setUint32(4, 36 + frames * channels * 2, true)
  text(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, channels, true)
  view.setUint32(24, buffer.sampleRate, true)
  view.setUint32(28, buffer.sampleRate * channels * 2, true)
  view.setUint16(32, channels * 2, true)
  view.setUint16(34, 16, true)
  text(36, 'data')
  view.setUint32(40, frames * channels * 2, true)
  const data = Array.from({ length: channels }, (_, c) => buffer.getChannelData(c))
  let offset = 44
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      const sample = Math.max(-1, Math.min(1, data[c][i]))
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true)
      offset += 2
    }
  }
  return new Blob([view], { type: 'audio/wav' })
}
