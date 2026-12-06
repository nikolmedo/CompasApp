import { DRUM_GATE_SECONDS, drumNote, isPluginSound } from '../core/plugins'
import { pressureGain } from '../core/pressure'
import { pickZone } from '../core/samples'
import { midiToFreq } from '../core/theory'
import { bankReady, loadBank, sampleBank, sampleBuffer } from './samples'
import type { PluginRack } from './pluginRack'
import { instrumentById, kitById, type DrumSpec, type InstrumentSpec, type KitSpec } from './sounds'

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
  /** The level the mix last asked for, so a swell knows where it ends. */
  volume: number
}

interface Voice {
  /** Every source to stop on release, including LFOs, the FM modulator and breath noise. */
  oscs: AudioScheduledSourceNode[]
  /** Pitch controls the bend wheel moves, with the detune each one has at rest. */
  bends: { param: AudioParam; base: number }[]
  amp: GainNode
  /** Pad pressure while the note is held (`setPressure`); 1 at rest. */
  press: GainNode
  spec: InstrumentSpec
  releaseTime: number
  released: boolean
}

const BEND_RANGE_CENTS = 200
/** Frequency ratios of the six oscillators in a cymbal, as in classic analogue drum machines. */
const METAL_RATIOS = [2, 3, 4.16, 5.43, 6.79, 8.21]

const driveCurves = new Map<number, Float32Array<ArrayBuffer>>()
/** Soft-clipping curve for an overdrive amount of 0-1, built once per amount. */
const crushCurves = new Map<number, Float32Array<ArrayBuffer>>()
/** A staircase transfer curve: the voice only takes 2^bits levels, the grit of early samplers and game consoles. */
function crushCurve(bits: number): Float32Array<ArrayBuffer> {
  let curve = crushCurves.get(bits)
  if (!curve) {
    const steps = 2 ** (bits - 1)
    curve = new Float32Array(4096)
    for (let i = 0; i < curve.length; i++) curve[i] = Math.round(((i / (curve.length - 1)) * 2 - 1) * steps) / steps
    crushCurves.set(bits, curve)
  }
  return curve
}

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
 * All sound is made here, on whichever context it is given: the live AudioContext for
 * playing, an OfflineAudioContext for exporting a loop. Instruments and pads with recordings
 * play them (see samples.ts); everything else is synthesized.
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
  /** Group -> the plugin channels it scheduled notes on. */
  private pluginGroups = new Map<string, Set<string>>()
  /** Round-robin counter per sample bank, so repeated hits play different recordings. */
  private rounds = new Map<string, number>()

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
    // Plugin notes run in the plugin host, which cannot tell groups apart: only the channels the group played on stop.
    const pluginChannels = this.pluginGroups.get(group)
    if (pluginChannels) {
      this.plugins?.allOff(this.ctx.currentTime, pluginChannels)
      this.pluginGroups.delete(group)
    }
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

  /**
   * VST3 instruments, on the live engine in the desktop app only. A sound id that names a plugin (`vst3:<id>`)
   * plays there; without a rack (exporting, or a plain browser) it is silent.
   */
  plugins: PluginRack | null = null

  /** Where a channel's sound enters the mix, for plugin audio. */
  channelInput = (channelId: string): AudioNode => this.channel(channelId).input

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
      channel = { input, reverbSend, delaySend, shape: { ...NEUTRAL_SHAPE }, volume: input.gain.value }
      this.channels.set(id, channel)
    }
    return channel
  }

  /** `time` lets a change land on the audio clock, as a Groove part's mix does where that part starts. */
  setVolume(channelId: string, volume: number, time = this.ctx.currentTime) {
    const channel = this.channel(channelId)
    channel.volume = volume
    channel.input.gain.setTargetAtTime(volume, time, 0.02)
  }

  /**
   * The Swell wheel effect: the channel's level climbs from silence to where the mix has it, along `points` (fractions
   * of `seconds`), starting at `time`. A later mix change takes over from wherever the ramp is.
   */
  swell(channelId: string, seconds: number, points: readonly { at: number; gain: number }[], time = this.ctx.currentTime) {
    const channel = this.channel(channelId)
    const gain = channel.input.gain
    gain.cancelAndHoldAtTime(time)
    gain.setValueAtTime(0.0001, time)
    for (const point of points.slice(1)) gain.linearRampToValueAtTime(Math.max(0.0001, channel.volume * point.gain), time + seconds * point.at)
  }

  setShape(channelId: string, shape: Partial<ChannelShape>) {
    Object.assign(this.channel(channelId).shape, shape)
  }

  /** Drops volume and send changes scheduled ahead on a channel, keeping where they stand now. */
  cancelMix(channelId: string) {
    const channel = this.channel(channelId)
    for (const param of [channel.input.gain, channel.reverbSend.gain, channel.delaySend.gain]) param.cancelAndHoldAtTime(this.ctx.currentTime)
  }

  setSends(channelId: string, reverb: number, delay: number, time = this.ctx.currentTime) {
    const channel = this.channel(channelId)
    channel.reverbSend.gain.setTargetAtTime(reverb, time, 0.03)
    channel.delaySend.gain.setTargetAtTime(delay, time, 0.03)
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
    if (spec.sampled) {
      const voice = this.startSampledVoice(channelId, spec, note, velocity, time)
      if (voice) return voice
    }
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
    const oscs: AudioScheduledSourceNode[] = []
    const lfo = (hz: number, depth: number) => {
      const source = ctx.createOscillator()
      source.frequency.value = hz
      const amount = ctx.createGain()
      amount.gain.value = depth
      source.connect(amount)
      source.start(time)
      oscs.push(source)
      return amount
    }
    if (spec.crush) {
      // The staircase is spread over the full -1..1 range, so the voice is raised into it and
      // brought back down after; otherwise quiet tails would round to silence.
      const push = ctx.createGain()
      push.gain.value = 3
      const crusher = ctx.createWaveShaper()
      crusher.curve = crushCurve(spec.crush)
      const trim = ctx.createGain()
      trim.gain.value = 1 / 3
      out.connect(push)
      push.connect(crusher)
      crusher.connect(trim)
      out = trim
    }
    if (spec.wah) {
      // Sweeps the tone filter by octaves, on top of its envelope.
      lfo(spec.wah[0], spec.wah[1] * 1200).connect(filter.detune)
    }
    if (spec.phaser) {
      // Four all-pass stages mixed with the dry sound cut notches that move with the LFO.
      const [hz, depth] = spec.phaser
      const sum = ctx.createGain()
      sum.gain.value = 0.7
      out.connect(sum)
      const sweep = lfo(hz, 700 * depth)
      let stage: AudioNode = out
      for (let i = 0; i < 4; i++) {
        const pass = ctx.createBiquadFilter()
        pass.type = 'allpass'
        pass.frequency.value = 900
        pass.Q.value = 0.7
        sweep.connect(pass.frequency)
        stage.connect(pass)
        stage = pass
      }
      stage.connect(sum)
      out = sum
    }
    if (spec.tremolo) {
      const [hz, depth] = spec.tremolo
      const wobble = ctx.createGain()
      wobble.gain.value = 1 - depth / 2
      lfo(hz, depth / 2).connect(wobble.gain)
      out.connect(wobble)
      out = wobble
    }
    const press = ctx.createGain()
    out.connect(press)
    press.connect(channel.input)

    const bends: Voice['bends'] = []
    // Voices go through parallel band-passes, one per formant, before the tone filter.
    let input: AudioNode = filter
    if (spec.formants) {
      input = ctx.createGain()
      for (const [hz, q, gain] of spec.formants) {
        const band = ctx.createBiquadFilter()
        band.type = 'bandpass'
        band.frequency.value = hz
        band.Q.value = q
        const level = ctx.createGain()
        level.gain.value = gain
        input.connect(band)
        band.connect(level)
        level.connect(filter)
      }
    }
    if (spec.breath) {
      const [hz, q, gain] = spec.breath
      const air = ctx.createBufferSource()
      air.buffer = this.noise
      air.loop = true
      const band = ctx.createBiquadFilter()
      band.type = 'bandpass'
      band.frequency.value = hz
      band.Q.value = q
      const level = ctx.createGain()
      level.gain.value = gain
      air.connect(band)
      band.connect(level)
      level.connect(filter)
      air.start(time, Math.random() * 0.5)
      oscs.push(air)
    }
    // Chorus: a slow LFO bends alternate oscillators in opposite directions, so the copies
    // drift against each other the way a chorus pedal's delayed copy does.
    let chorusUp: GainNode | undefined
    let chorusDown: GainNode | undefined
    if (spec.chorus) {
      const lfo = ctx.createOscillator()
      lfo.frequency.value = 0.7
      chorusUp = ctx.createGain()
      chorusUp.gain.value = spec.chorus
      chorusDown = ctx.createGain()
      chorusDown.gain.value = -spec.chorus
      lfo.connect(chorusUp)
      lfo.connect(chorusDown)
      lfo.start(time)
      oscs.push(lfo)
    }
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
      const chorus = bends.length % 2 ? chorusDown : chorusUp
      chorus?.connect(osc.detune)
      const gain = ctx.createGain()
      gain.gain.value = part.gain
      osc.connect(gain)
      gain.connect(input)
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
      bends.push({ param: osc.detune, base: part.detune })
    }
    return { oscs, bends, amp, press, spec, releaseTime: release, released: false }
  }

  /**
   * A recorded note: the nearest recording, repitched, through the same tone filter and
   * envelope knobs as a synthesized voice. Undefined while the bank is still loading, so the
   * caller plays the synthesized patch instead of nothing.
   */
  private startSampledVoice(channelId: string, spec: InstrumentSpec, note: number, velocity: number, time: number): Voice | undefined {
    const bank = sampleBank(spec.id)
    if (!bank || !spec.sampled) return undefined
    if (!bankReady(spec.id)) {
      void loadBank(spec.id)
      return undefined
    }
    const pick = pickZone(bank, note + spec.octave * 12, velocity)
    const buffer = pick && sampleBuffer(pick.zone.file)
    if (!pick || !buffer) return undefined
    const { ctx } = this
    const shape = this.channel(channelId).shape
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.playbackRate.value = pick.rate
    const loop = pick.zone.loop ?? (pick.zone.loopFrames && [pick.zone.loopFrames[0] / buffer.sampleRate, pick.zone.loopFrames[1] / buffer.sampleRate])
    if (loop && loop[1] <= buffer.duration) {
      source.loop = true
      ;[source.loopStart, source.loopEnd] = loop
    }
    source.detune.value = this.bendCents
    const oscs: AudioScheduledSourceNode[] = [source]
    if (this.vibratoDepth > 0) {
      const lfo = ctx.createOscillator()
      lfo.frequency.value = 5.2
      const depth = ctx.createGain()
      depth.gain.value = this.vibratoDepth * 40
      lfo.connect(depth)
      depth.connect(source.detune)
      lfo.start(time)
      oscs.push(lfo)
    }
    // Wide open at the centre of the Tone knob: the recording is already the sound; turning
    // the knob down darkens it the way it darkens a synthesized patch.
    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = Math.min(20000, 16000 * 2 ** ((shape.tone - 0.5) * 5))
    filter.Q.value = 0.5 + shape.resonance * 14
    const amp = ctx.createGain()
    const level = 0.5 * spec.sampled.gain * (pick.zone.gain ?? 1) * (0.35 + 0.65 * velocity)
    const attack = 0.002 + shape.attack * 0.8
    amp.gain.setValueAtTime(0, time)
    amp.gain.linearRampToValueAtTime(level, time + attack)
    source.connect(filter)
    filter.connect(amp)
    const press = ctx.createGain()
    amp.connect(press)
    press.connect(this.channel(channelId).input)
    source.start(time)
    const release = spec.sampled.release * 2 ** ((shape.release - 0.5) * 4)
    return { oscs, bends: [{ param: source.detune, base: 0 }], amp, press, spec, releaseTime: release, released: false }
  }

  /** A recorded drum hit, when the pad has one and its bank is loaded. */
  private sampledHit(hit: string, velocity: number, time: number, out: AudioNode, group?: string): boolean {
    const id = `drum:${hit}`
    const bank = sampleBank(id)
    if (!bank) return false
    if (!bankReady(id)) {
      void loadBank(id)
      return false
    }
    const round = this.rounds.get(id) ?? 0
    this.rounds.set(id, round + 1)
    const pick = pickZone(bank, 60, velocity, round)
    const buffer = pick && sampleBuffer(pick.zone.file)
    if (!buffer) return false
    const source = this.ctx.createBufferSource()
    source.buffer = buffer
    const gain = this.ctx.createGain()
    // The layer already carries most of the dynamics; this keeps soft hits inside a layer softer.
    gain.gain.value = 0.85 * (pick?.zone.gain ?? 1) * (0.55 + 0.45 * velocity)
    source.connect(gain)
    gain.connect(out)
    this.trackNode(group, source)
    source.start(time)
    return true
  }

  private releaseVoice(voice: Voice, time: number) {
    if (voice.released) return
    voice.released = true
    // Hold the level the attack reached: cancelling the ramp outright would drop a note
    // released mid-attack (slow pads, a high Attack knob) back to silence.
    const gain = voice.amp.gain
    if (gain.cancelAndHoldAtTime) gain.cancelAndHoldAtTime(time)
    else gain.cancelScheduledValues(time)
    gain.setTargetAtTime(0, time, voice.releaseTime / 4)
    for (const osc of voice.oscs) osc.stop(time + voice.releaseTime * 1.5 + 0.1)
  }

  /** Starts a held note (live playing). `key` identifies it for noteOff. */
  noteOn(channelId: string, instrumentId: string, note: number, velocity: number, time = this.ctx.currentTime) {
    if (isPluginSound(instrumentId)) {
      this.plugins?.noteOn(channelId, instrumentId, note, velocity, time)
      return
    }
    const key = `${channelId}:${note}`
    const previous = this.live.get(key)
    if (previous) this.releaseVoice(previous, this.ctx.currentTime)
    this.sustained.delete(key)
    this.live.set(key, this.startVoice(channelId, instrumentById(instrumentId), note, velocity, time))
  }

  noteOff(channelId: string, note: number) {
    // Plugins get every release; the sustain pedal reaches them as controller 64 and they hold notes themselves.
    this.plugins?.noteOff(channelId, note, this.ctx.currentTime)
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
    if (isPluginSound(instrumentId)) {
      this.plugins?.playNote(channelId, instrumentId, note, velocity, time, seconds)
      if (group) {
        const channels = this.pluginGroups.get(group) ?? new Set<string>()
        channels.add(channelId)
        this.pluginGroups.set(group, channels)
      }
      return
    }
    const voice = this.startVoice(channelId, instrumentById(instrumentId), note, velocity, time)
    for (const osc of voice.oscs) this.trackNode(group, osc)
    this.releaseVoice(voice, time + Math.max(0.03, seconds))
  }

  setSustain(on: boolean) {
    this.plugins?.controller(64, on ? 1 : 0, this.ctx.currentTime)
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
    this.plugins?.controller(129, (amount + 1) / 2, this.ctx.currentTime)
    this.bendCents = amount * BEND_RANGE_CENTS
    for (const voice of this.live.values()) {
      for (const { param, base } of voice.bends) param.setTargetAtTime(base + this.bendCents, this.ctx.currentTime, 0.01)
    }
  }

  /**
   * Pad pressure, 0..1, on notes held on a channel: their level follows it (`pressureGain`), and a plugin on that
   * channel gets it as channel aftertouch (VST3 controller 128), through its own mapping.
   */
  setPressure(channelId: string, notes: readonly number[], pressure: number) {
    const time = this.ctx.currentTime
    this.plugins?.controller(128, Math.min(1, Math.max(0, pressure)), time, [channelId])
    for (const note of notes) this.live.get(`${channelId}:${note}`)?.press.gain.setTargetAtTime(pressureGain(pressure), time, 0.03)
  }

  /** Mod wheel, 0..1: vibrato depth for notes played from now on. */
  setMod(amount: number) {
    this.plugins?.controller(1, amount, this.ctx.currentTime)
    this.vibratoDepth = amount
  }

  allNotesOff() {
    this.plugins?.allOff(this.ctx.currentTime)
    for (const voice of this.live.values()) this.releaseVoice(voice, this.ctx.currentTime)
    this.live.clear()
    this.sustained.clear()
  }

  private kitBuses = new Map<string, AudioNode>()

  /** Where a kit's synthesized pads go: straight to the channel, or through the kit's drive, crush and low-pass. */
  private kitBus(channelId: string, kit: KitSpec): AudioNode {
    const input = this.channel(channelId).input
    if (!kit.drive && !kit.crush && !kit.lowpass) return input
    const key = `${channelId}:${kit.id}`
    let bus = this.kitBuses.get(key)
    if (bus) return bus
    const { ctx } = this
    bus = ctx.createGain()
    let out: AudioNode = bus
    const shape = (curve: Float32Array<ArrayBuffer>, push: number, trim: number) => {
      const up = ctx.createGain()
      up.gain.value = push
      const shaper = ctx.createWaveShaper()
      shaper.curve = curve
      const down = ctx.createGain()
      down.gain.value = trim
      out.connect(up)
      up.connect(shaper)
      shaper.connect(down)
      out = down
    }
    if (kit.drive) shape(driveCurve(kit.drive), 1.6, 1 / (1 + kit.drive))
    if (kit.crush) shape(crushCurve(kit.crush), 1.5, 1 / 1.5)
    if (kit.lowpass) {
      const filter = ctx.createBiquadFilter()
      filter.type = 'lowpass'
      filter.frequency.value = kit.lowpass
      out.connect(filter)
      out = filter
    }
    out.connect(input)
    this.kitBuses.set(key, bus)
    return bus
  }

  /**
   * Where a drum hit goes once its channel's knobs shape it: Tone and Resonance set a low-pass, Attack fades the hit in,
   * and on a recording Release below the middle fades it out sooner (synthesized pads stretch their decays instead,
   * `drumStretch`). Neutral knobs, the loop's pads among them, leave the hit as it was.
   */
  private drumShaper(channelId: string, out: AudioNode, time: number, recording: boolean): AudioNode {
    const shape = this.channel(channelId).shape
    const fade = recording && shape.release < 0.5
    if (shape.tone === 0.5 && shape.resonance === 0 && shape.attack === 0 && !fade) return out
    const filter = this.ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = Math.min(20000, 16000 * 2 ** ((shape.tone - 0.5) * 5))
    filter.Q.value = 0.5 + shape.resonance * 14
    const amp = this.ctx.createGain()
    const attack = shape.attack * 0.3
    amp.gain.setValueAtTime(attack > 0 ? 0 : 1, time)
    if (attack > 0) amp.gain.linearRampToValueAtTime(1, time + attack)
    if (fade) amp.gain.setTargetAtTime(0, time + attack + 0.01, 0.4 * this.drumStretch(channelId))
    filter.connect(amp)
    amp.connect(out)
    return filter
  }

  /** How much a channel's Release knob stretches synthesized drum decays: none in the middle, a quarter to four times. */
  private drumStretch(channelId: string): number {
    return 2 ** ((this.channel(channelId).shape.release - 0.5) * 4)
  }

  drum(channelId: string, kitId: string, padIndex: number, velocity: number, time = this.ctx.currentTime, group?: string) {
    const sample = this.samples.get(padIndex)
    if (sample) {
      // The player's own audio files play as recorded, without the kit's effects.
      const out = this.drumShaper(channelId, this.channel(channelId).input, time, true)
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
    if (isPluginSound(kitId)) {
      this.playNote(channelId, kitId, drumNote(padIndex), velocity, time, DRUM_GATE_SECONDS, group)
      return
    }
    const kit = kitById(kitId)
    const spec: DrumSpec | undefined = kit.pads[padIndex]
    if (!spec) return
    const bus = this.kitBus(channelId, kit)
    if (spec.sample && this.sampledHit(spec.sample, velocity, time, this.drumShaper(channelId, bus, time, true), group)) return
    const out = this.drumShaper(channelId, bus, time, false)
    const stretch = this.drumStretch(channelId)
    const level = 0.3 + 0.7 * velocity
    if (spec.tone) {
      const [from, to, shortDecay, gain, type = 'sine'] = spec.tone
      const decay = shortDecay * stretch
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
      const [base, highpass, shortDecay, gain] = spec.metal
      const decay = shortDecay * stretch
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
      const [type, frequency, q, shortDecay, gain] = spec.noise
      const decay = shortDecay * stretch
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
