import { pluginIdOf, staleEcho, withParamValue, type PluginParam } from '../core/plugins'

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
  /** Opens an instance; with `state`, the plugin starts from that state (as `state` or a `state` event gave it). */
  open(id: string, sampleRate: number, maxBlock: number, state?: string): Promise<{ inst: number; name: string; editor: boolean } | { error: string }>
  close(inst: number): Promise<void>
  editor(inst: number): Promise<void>
  /** The instance's current state, null when the plugin gives none in time or it is too large to keep. */
  state(inst: number): Promise<string | null>
  onEvent(listener: (event: PluginEvent) => void): () => void
}

/**
 * `stopped`: the host exited and took every instance with it. `state`: an instance's plugin changed its sound.
 * `params`: an instance's parameters and selected program, as asked. `param`: one value changed, by the plugin itself
 * or as the echo of one the app set. `paramsChanged`: many changed (a preset), ask for the list again.
 */
export type PluginEvent =
  | { type: 'stopped' }
  | { type: 'state'; inst: number; state: string }
  | { type: 'params'; inst: number; program: string | null; count: number; params: PluginParam[] }
  | { type: 'param'; inst: number; id: number; value: number; text: string }
  | { type: 'paramsChanged'; inst: number }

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
  /** The plugin's parameters as last listed and updated since; null until the first list arrives. */
  params: PluginParam[] | null = null
  program: string | null = null
  /** Parameter id -> the last value the app set and when, to drop echoes of older ones. */
  readonly sent = new Map<number, { value: number; at: number }>()

  constructor(readonly ctx: AudioContext, readonly sound: string, output: AudioNode) {
    this.node = new AudioWorkletNode(ctx, 'compas-plugin-stream', {
      numberOfInputs: 0,
      outputChannelCount: [2],
      processorOptions: { lead: LEAD_FRAMES, block: BLOCK },
    })
    this.node.connect(output)
  }

  /** Opens the instance from `state` when there is one; `onFailed` hears why when the host could not. */
  async start(bridge: PluginBridge, id: string, state: string | undefined, onReady: () => void, onFailed: (error: string) => void) {
    const reply = await bridge.open(id, this.ctx.sampleRate, BLOCK, state).catch(() => ({ error: 'bridge' }))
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
    // After the load and any restored state: the values the plugin plays with now.
    this.askParams()
  }

  askParams() {
    this.node.port.postMessage({ t: 'params' })
  }

  /** Sets a parameter now: the knobs are live, like a key played. */
  param(id: number, value: number) {
    this.node.port.postMessage({ t: 'param', frame: this.frame(this.ctx.currentTime), id, value })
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
    /** Told the channels whose plugin is open, and those of them with a window of their own, whenever either changes. */
    private onEditors: (editors: string[], open: string[]) => void = () => {},
    /** Told whether a plugin opened: null when it did, else the host's reason. */
    private onOpened: (sound: string, error: string | null) => void = () => {},
    /** The state a channel's plugin last had, to open it with that sound again. */
    private stateFor: (channelId: string, sound: string) => string | undefined = () => undefined,
    /** Told a channel's plugin state whenever the plugin changes it, or the app asks (`captureStates`). */
    private onState: (channelId: string, sound: string, state: string) => void = () => {},
    /** Told a channel whose parameter list or program changed, or that no longer has a plugin (`paramsOf`). */
    private onParams: (channelId: string) => void = () => {},
  ) {
    bridge.onEvent((event) => {
      // The host stopped (a plugin crashed it): every instance is gone, so each channel opens again when used,
      // from the state it last reported.
      if (event.type === 'stopped') this.reset()
      else if (event.type === 'state') {
        for (const [channelId, channel] of this.channels) if (channel.inst === event.inst && !channel.closed) this.onState(channelId, channel.sound, event.state)
      } else this.paramEvent(event)
    })
  }

  private paramEvent(event: Extract<PluginEvent, { type: 'params' | 'param' | 'paramsChanged' }>) {
    const found = [...this.channels].find(([, channel]) => channel.inst === event.inst && !channel.closed)
    if (!found) return
    const [channelId, channel] = found
    if (event.type === 'paramsChanged') {
      channel.askParams()
      return
    }
    if (event.type === 'params') {
      channel.params = event.params
      channel.program = event.program
    } else {
      if (!channel.params) return
      // While a knob turns faster than the echoes come back, keep the newest value set but show the latest text.
      const current = channel.params.find((param) => param.id === event.id)
      const stale = current !== undefined && staleEcho(channel.sent.get(event.id), event.value, performance.now())
      channel.params = withParamValue(channel.params, event.id, stale ? current.value : event.value, event.text)
      // Another program chosen in the plugin's window: its name and values come with a new list.
      if (channel.params.find((param) => param.id === event.id)?.program) channel.askParams()
    }
    this.onParams(channelId)
  }

  /** A channel's plugin parameters and selected program, null while it has no plugin open or no list yet. */
  paramsOf(channelId: string): { program: string | null; params: PluginParam[] } | null {
    const channel = this.channels.get(channelId)
    return channel?.params && !channel.closed ? { program: channel.program, params: channel.params } : null
  }

  /** Sets a parameter of a channel's plugin, from a knob. The plugin's text for it comes back as a `param` event. */
  param(channelId: string, id: number, value: number) {
    const channel = this.channels.get(channelId)
    if (!channel?.params || channel.inst === null || channel.closed) return
    channel.sent.set(id, { value, at: performance.now() })
    channel.params = withParamValue(channel.params, id, value, channel.params.find((param) => param.id === id)?.text ?? '')
    channel.param(id, value)
    this.onParams(channelId)
  }

  /** Closes a channel's instance; its parameters go with it. */
  private drop(channelId: string) {
    this.channels.get(channelId)?.close(this.bridge)
    this.channels.delete(channelId)
    this.onParams(channelId)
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
    if (this.channels.has(channelId)) this.drop(channelId)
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
      this.stateFor(channelId, sound),
      () => {
        this.onOpened(sound, null)
        this.reportEditors()
      },
      (error) => {
        if (this.channels.get(channelId) === channel) this.drop(channelId)
        this.failedAt.set(sound, performance.now())
        this.onOpened(sound, error)
        this.reportEditors()
      },
    )
    return channel
  }

  /** Opens and closes instances so that exactly the channels in `sounds` (channel id -> plugin sound) have one. */
  sync(sounds: ReadonlyMap<string, string>) {
    for (const [channelId, channel] of this.channels) if (sounds.get(channelId) !== channel.sound) this.drop(channelId)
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

  /** Closes every instance and opens the channels in `sounds` again, each from its current state (a song was opened). */
  reopen(sounds: ReadonlyMap<string, string>) {
    for (const channelId of [...this.channels.keys()]) this.drop(channelId)
    this.pending.clear()
    this.sync(sounds)
  }

  /**
   * A MIDI controller to every plugin, or only to `channelIds`, through each plugin's own mapping: sustain (64),
   * channel aftertouch (128), pitch bend (129).
   */
  controller(controller: number, value: number, time: number, channelIds?: Iterable<string>) {
    const only = channelIds ? new Set(channelIds) : null
    for (const [channelId, channel] of this.channels) if (!only || only.has(channelId)) channel.cc(controller, value, time)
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

  /**
   * Reads the state of every open plugin and reports it through `onState`: before a song is saved, for plugins that
   * change their sound without telling the host.
   */
  async captureStates() {
    await Promise.all(
      [...this.channels].map(async ([channelId, channel]) => {
        if (channel.inst === null || channel.closed) return
        const state = await this.bridge.state(channel.inst).catch(() => null)
        if (state && this.channels.get(channelId) === channel) this.onState(channelId, channel.sound, state)
      }),
    )
  }

  editor(channelId: string) {
    const channel = this.channels.get(channelId)
    if (channel?.inst != null) void this.bridge.editor(channel.inst)
  }

  private reportEditors() {
    const open = [...this.channels].filter(([, channel]) => channel.inst !== null && !channel.closed)
    this.onEditors(
      open.filter(([, channel]) => channel.editor).map(([channelId]) => channelId),
      open.map(([channelId]) => channelId),
    )
  }

  private reset() {
    for (const [channelId, channel] of [...this.channels]) {
      channel.inst = null
      this.drop(channelId)
    }
    this.pending.clear()
    this.reportEditors()
  }
}

/** A note for an offline render, on the frames of the rendered audio. */
export interface OfflineNote {
  frame: number
  on: boolean
  pitch: number
  velocity: number
}

/** Frames per block of an offline render, and how many blocks may be asked for before the first comes back. */
const OFFLINE_BLOCK = 2048
const OFFLINE_WINDOW = 8
/** An offline render that gets no block for this long has lost its instance (the host stopped or hung). */
const OFFLINE_STALL_MS = 15000
/** How long a plugin may take to make its first sound, and how long its probe note is left to fade. */
const WARM_UP_MS = 30000
const WARM_UP_FADE_SECONDS = 3
/** Blocks between two starts of the probe note. */
const PROBE_EVERY = 8
/** Below this a block counts as silent. */
const AUDIBLE = 1e-4

type Block = { frame: number; left: Float32Array; right: Float32Array }

/**
 * Renders a plugin without playing it: a separate instance, opened from `state`, is given every note up front and
 * asked for its audio block after block, as fast as the host renders them. Nothing reaches the speakers and the
 * live instances are not touched. The instance is closed at the end, whatever happens.
 *
 * Some plugins (AIR's) load their samples in the background after the instance opens and render silence until then.
 * So the instance first plays the render's first note on its own, block by block, until it sounds (or `WARM_UP_MS`
 * passes), lets it fade, and only then renders the notes, from a later frame.
 */
export async function renderPluginOffline(
  bridge: PluginBridge,
  sound: string,
  state: string | undefined,
  sampleRate: number,
  notes: OfflineNote[],
  frames: number,
): Promise<{ left: Float32Array; right: Float32Array } | { error: string }> {
  const id = pluginIdOf(sound)
  if (!id) return { error: 'not a plugin' }
  const reply = await bridge.open(id, sampleRate, OFFLINE_BLOCK, state).catch(() => ({ error: 'bridge' }))
  if ('error' in reply) return reply
  let port: MessagePort | null = null
  try {
    port = await Promise.race([portFor(reply.inst), new Promise<null>((resolve) => setTimeout(() => resolve(null), OFFLINE_STALL_MS))])
    if (!port) return { error: 'no audio port' }
    const link = port
    // Blocks by frame, and whoever waits for one.
    const arrived = new Map<number, Block>()
    let waiter: (() => void) | null = null
    link.onmessage = (event) => {
      const block = event.data as Partial<Block> | null
      if (!block || typeof block.frame !== 'number' || !block.left) return
      arrived.set(block.frame, { frame: block.frame, left: block.left, right: block.right ?? block.left })
      waiter?.()
    }
    const next = () =>
      new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('stalled')), OFFLINE_STALL_MS)
        waiter = () => {
          clearTimeout(timer)
          waiter = null
          resolve()
        }
      })
    const render = (frame: number) => link.postMessage({ t: 'render', frame, frames: OFFLINE_BLOCK })
    const note = (frame: number, on: boolean, pitch: number, velocity: number) =>
      link.postMessage({ t: 'note', frame: Math.max(0, Math.round(frame)), on, pitch, velocity: on ? velocity : 0 })

    let offset = 0
    const probe = notes.find((item) => item.on)
    if (probe) {
      const until = performance.now() + WARM_UP_MS
      for (let count = 0; ; count++) {
        // A note that starts while the plugin is still loading stays silent, so the probe starts again now and then.
        if (count % PROBE_EVERY === 0) {
          note(offset, false, probe.pitch, 0)
          note(offset, true, probe.pitch, probe.velocity)
        }
        render(offset)
        while (!arrived.has(offset)) await next()
        const block = arrived.get(offset)!
        arrived.delete(offset)
        offset += OFFLINE_BLOCK
        if (block.left.some((v) => Math.abs(v) > AUDIBLE) || performance.now() > until) break
        // The plugin is still loading on its own threads: give it time instead of rendering silence as fast as possible.
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
      link.postMessage({ t: 'alloff', frame: offset })
      const faded = offset + Math.ceil((WARM_UP_FADE_SECONDS * sampleRate) / OFFLINE_BLOCK) * OFFLINE_BLOCK
      for (let frame = offset; frame < faded; frame += OFFLINE_BLOCK) render(frame)
      while ([...arrived.keys()].filter((frame) => frame >= offset).length < (faded - offset) / OFFLINE_BLOCK) await next()
      arrived.clear()
      offset = faded
    }

    for (const item of [...notes].sort((a, b) => a.frame - b.frame)) note(offset + item.frame, item.on, item.pitch, item.velocity)
    const left = new Float32Array(frames)
    const right = new Float32Array(frames)
    const total = Math.ceil(frames / OFFLINE_BLOCK)
    let asked = 0
    let received = 0
    const ask = () => {
      while (asked < total && asked - received < OFFLINE_WINDOW) render(offset + asked++ * OFFLINE_BLOCK)
    }
    ask()
    while (received < total) {
      if (arrived.size === 0) await next()
      for (const [frame, block] of arrived) {
        arrived.delete(frame)
        const at = frame - offset
        const room = Math.max(0, Math.min(block.left.length, frames - at))
        left.set(block.left.subarray(0, room), at)
        right.set(block.right.subarray(0, room), at)
        received++
      }
      ask()
    }
    return { left, right }
  } catch {
    return { error: 'render failed' }
  } finally {
    port?.close()
    void bridge.close(reply.inst)
  }
}
