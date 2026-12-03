import { pluginIdOf } from '../core/plugins'

/** How far ahead of the playhead plugin audio is asked for, in frames: the latency of live notes on a plugin. */
const LEAD_FRAMES = 2048
/** The block size the worklet (public/plugin-stream.js) asks the host for, and so the largest it renders. */
const BLOCK = 256
/** After a plugin fails to open, notes on it are ignored for this long instead of asking the host again each time. */
const RETRY_AFTER_MS = 5000

/** Exposed by electron/preload.cjs as `window.compas.plugins`. */
export interface PluginBridge {
  list(): Promise<PluginSnapshot | null>
  rescan(): Promise<PluginSnapshot | null>
  chooseFolder(): Promise<PluginSnapshot | null>
  clearFolder(): Promise<PluginSnapshot | null>
  open(id: string, sampleRate: number, maxBlock: number): Promise<{ inst: number; name: string; editor: boolean } | { error: string }>
  close(inst: number): Promise<void>
  editor(inst: number): Promise<void>
  onEvent(listener: (event: { type: 'stopped' }) => void): () => void
}

export interface PluginSnapshot {
  available: boolean
  folder: string | null
  plugins: { id: string; name: string; vendor: string }[]
}

/** Ports arrive through window.postMessage from the preload script, possibly before `open` resolves. */
const ports = new Map<number, MessagePort>()
const portWaiters = new Map<number, (port: MessagePort) => void>()
if (typeof window !== 'undefined') {
  window.addEventListener('message', (event) => {
    const inst = (event.data as { compasPluginPort?: unknown } | null)?.compasPluginPort
    if (event.source !== window || typeof inst !== 'number' || !event.ports[0]) return
    const waiter = portWaiters.get(inst)
    if (waiter) {
      portWaiters.delete(inst)
      waiter(event.ports[0])
    } else ports.set(inst, event.ports[0])
  })
}

function portFor(inst: number): Promise<MessagePort> {
  const ready = ports.get(inst)
  if (ready) {
    ports.delete(inst)
    return Promise.resolve(ready)
  }
  return new Promise((resolve) => portWaiters.set(inst, resolve))
}

let workletLoaded: Promise<void> | null = null

function loadWorklet(ctx: AudioContext) {
  workletLoaded ??= ctx.audioWorklet.addModule('./plugin-stream.js').catch((error: unknown) => {
    // Let the next note try again rather than keep a rejected promise.
    workletLoaded = null
    throw error
  })
  return workletLoaded
}

/** One plugin instance playing into one engine channel. */
class PluginChannel {
  readonly node: AudioWorkletNode
  inst: number | null = null
  editor = false
  closed = false

  constructor(readonly ctx: AudioContext, readonly sound: string, output: AudioNode) {
    this.node = new AudioWorkletNode(ctx, 'compas-plugin-stream', {
      numberOfInputs: 0,
      outputChannelCount: [2],
      processorOptions: { lead: LEAD_FRAMES, block: BLOCK },
    })
    this.node.connect(output)
  }

  /** Opens the instance; `onFailed` hears why when the host could not. */
  async start(bridge: PluginBridge, id: string, onReady: () => void, onFailed: (error: string) => void) {
    const reply = await bridge.open(id, this.ctx.sampleRate, BLOCK).catch(() => ({ error: 'bridge' }))
    if ('error' in reply) {
      if (!this.closed) onFailed(reply.error)
      return
    }
    this.inst = reply.inst
    if (this.closed) {
      void bridge.close(reply.inst)
      return
    }
    this.editor = reply.editor
    onReady()
    const port = await portFor(reply.inst)
    this.node.port.postMessage({ t: 'link' }, [port])
  }

  private frame(time: number) {
    return Math.max(0, Math.round(time * this.ctx.sampleRate))
  }

  note(on: boolean, pitch: number, velocity: number, time: number) {
    this.node.port.postMessage({ t: 'note', frame: this.frame(time), on, pitch, velocity: on ? velocity : 0 })
  }

  cc(controller: number, value: number, time: number) {
    this.node.port.postMessage({ t: 'cc', frame: this.frame(time), controller, value })
  }

  allOff(time: number) {
    this.node.port.postMessage({ t: 'alloff', frame: this.frame(time) })
  }

  tempo(bpm: number) {
    this.node.port.postMessage({ t: 'tempo', bpm })
  }

  close(bridge: PluginBridge) {
    this.closed = true
    this.node.port.postMessage({ t: 'close' })
    this.node.disconnect()
    if (this.inst !== null) void bridge.close(this.inst)
  }
}

/**
 * The VST3 instruments the live engine plays, one instance per channel whose sound is a plugin. Instances open
 * when a channel first needs one and close when the channel moves to another sound.
 */
export class PluginRack {
  private channels = new Map<string, PluginChannel>()
  /** Channels waiting for the worklet module, so a note-off sent meanwhile follows its note-on. */
  private pending = new Map<string, { sound: string; channel: Promise<PluginChannel | null> }>()
  /** Plugin sound -> when it last failed to open (performance.now()). */
  private failedAt = new Map<string, number>()
  private bpm: number | null = null

  constructor(
    private ctx: AudioContext,
    private bridge: PluginBridge,
    private outputFor: (channelId: string) => AudioNode,
    /** Told the channels whose plugin has its own window, whenever that set changes. */
    private onEditors: (channelIds: string[]) => void = () => {},
    /** Told whether a plugin opened: null when it did, else the host's reason. */
    private onOpened: (sound: string, error: string | null) => void = () => {},
  ) {
    bridge.onEvent((event) => {
      // The host stopped (a plugin crashed it): every instance is gone, so each channel opens again when used.
      if (event.type === 'stopped') this.reset()
    })
  }

  private ensure(channelId: string, sound: string): Promise<PluginChannel | null> {
    const current = this.channels.get(channelId)
    if (current && current.sound === sound) return Promise.resolve(current)
    const waiting = this.pending.get(channelId)
    if (waiting && waiting.sound === sound) return waiting.channel
    const channel = this.create(channelId, sound).finally(() => {
      if (this.pending.get(channelId)?.channel === channel) this.pending.delete(channelId)
    })
    this.pending.set(channelId, { sound, channel })
    return channel
  }

  private async create(channelId: string, sound: string): Promise<PluginChannel | null> {
    const id = pluginIdOf(sound)
    this.channels.get(channelId)?.close(this.bridge)
    this.channels.delete(channelId)
    if (!id || performance.now() - (this.failedAt.get(sound) ?? -Infinity) < RETRY_AFTER_MS) return null
    try {
      await loadWorklet(this.ctx)
    } catch {
      return null
    }
    const existing = this.channels.get(channelId)
    if (existing && existing.sound === sound) return existing
    if (this.pending.get(channelId)?.sound !== sound) return null
    const channel = new PluginChannel(this.ctx, sound, this.outputFor(channelId))
    this.channels.set(channelId, channel)
    if (this.bpm !== null) channel.tempo(this.bpm)
    void channel.start(
      this.bridge,
      id,
      () => {
        this.onOpened(sound, null)
        this.reportEditors()
      },
      (error) => {
        if (this.channels.get(channelId) === channel) {
          channel.close(this.bridge)
          this.channels.delete(channelId)
        }
        this.failedAt.set(sound, performance.now())
        this.onOpened(sound, error)
      },
    )
    return channel
  }

  /** Opens and closes instances so that exactly the channels in `sounds` (channel id -> plugin sound) have one. */
  sync(sounds: ReadonlyMap<string, string>) {
    for (const [channelId, channel] of this.channels) {
      if (sounds.get(channelId) !== channel.sound) {
        channel.close(this.bridge)
        this.channels.delete(channelId)
      }
    }
    for (const [channelId, waiting] of this.pending) if (sounds.get(channelId) !== waiting.sound) this.pending.delete(channelId)
    this.reportEditors()
    for (const [channelId, sound] of sounds) void this.ensure(channelId, sound)
  }

  noteOn(channelId: string, sound: string, pitch: number, velocity: number, time: number) {
    const ready = this.channels.get(channelId)
    if (ready?.sound === sound) ready.note(true, pitch, velocity, time)
    else void this.ensure(channelId, sound).then((channel) => channel?.note(true, pitch, velocity, time))
  }

  noteOff(channelId: string, pitch: number, time: number) {
    const waiting = this.pending.get(channelId)
    if (waiting) void waiting.channel.then((channel) => channel?.note(false, pitch, 0, time))
    else this.channels.get(channelId)?.note(false, pitch, 0, time)
  }

  playNote(channelId: string, sound: string, pitch: number, velocity: number, time: number, seconds: number) {
    this.noteOn(channelId, sound, pitch, velocity, time)
    const end = time + Math.max(0.03, seconds)
    const ready = this.channels.get(channelId)
    if (ready?.sound === sound) ready.note(false, pitch, 0, end)
    else void this.ensure(channelId, sound).then((channel) => channel?.note(false, pitch, 0, end))
  }

  /** A MIDI controller to every plugin, through each plugin's own mapping: sustain (64), pitch bend (129). */
  controller(controller: number, value: number, time: number) {
    for (const channel of this.channels.values()) channel.cc(controller, value, time)
  }

  /** Stops every sounding and scheduled plugin note from `time` on, on every channel or only on `channelIds`. */
  allOff(time: number, channelIds?: Iterable<string>) {
    const only = channelIds ? new Set(channelIds) : null
    for (const [channelId, channel] of this.channels) if (!only || only.has(channelId)) channel.allOff(time)
  }

  /** The song tempo, for plugins with tempo-synced effects and arpeggiators. */
  tempo(bpm: number) {
    this.bpm = bpm
    for (const channel of this.channels.values()) channel.tempo(bpm)
  }

  editor(channelId: string) {
    const channel = this.channels.get(channelId)
    if (channel?.inst != null) void this.bridge.editor(channel.inst)
  }

  private reportEditors() {
    this.onEditors([...this.channels].filter(([, channel]) => channel.editor && !channel.closed).map(([channelId]) => channelId))
  }

  private reset() {
    for (const channel of this.channels.values()) {
      channel.inst = null
      channel.close(this.bridge)
    }
    this.channels.clear()
    this.pending.clear()
    this.reportEditors()
  }
}
