import type { Engine } from '../audio/engine'
import { PluginRack, renderPluginOffline, type OfflineNote, type PluginBridge, type PluginSnapshot } from '../audio/pluginRack'
import { failureMessage, isPluginSound, keepPluginStates, knobSummary, pluginStateFor, withPluginState, type PluginKnobs } from '../core/plugins'
import { get, set, useStore, type State } from './store'

const bridge = (): PluginBridge | undefined => (typeof window !== 'undefined' ? window.compas?.plugins : undefined)

function apply(snapshot: PluginSnapshot | null) {
  if (!snapshot) {
    set({ pluginScan: 'unavailable', plugins: [] })
    return
  }
  set({ pluginScan: snapshot.available ? 'ready' : 'unavailable', plugins: snapshot.plugins, pluginFolder: snapshot.folder })
}

async function run(request: (plugins: PluginBridge) => Promise<PluginSnapshot | null>) {
  const plugins = bridge()
  if (!plugins) {
    set({ pluginScan: 'unavailable' })
    return
  }
  set({ pluginScan: 'scanning', pluginFailures: {} })
  apply(await request(plugins).catch(() => null))
}

/** Reads the installed plugins at startup; the main process scans only what changed since last time. */
export const initPlugins = () => run((plugins) => plugins.list())
export const rescanPlugins = () => run((plugins) => plugins.rescan())
export const choosePluginFolder = () => run((plugins) => plugins.chooseFolder())
export const clearPluginFolder = () => run((plugins) => plugins.clearFolder())

/** Engine channel id -> plugin sound, for every loop layer, Groove synth track and Groove kit that plays a plugin. */
export function pluginChannels(state: Pick<State, 'tracks' | 'groove'>): Map<string, string> {
  const channels = new Map<string, string>()
  for (const track of state.tracks) if (isPluginSound(track.sound)) channels.set(track.id, track.sound)
  for (const track of state.groove.tracks) if (track.kind === 'synth' && isPluginSound(track.sound)) channels.set(`groove:${track.id}`, track.sound)
  if (isPluginSound(state.groove.kit)) channels.set('groove:drums', state.groove.kit)
  return channels
}

let rack: PluginRack | null = null

/**
 * How often the store hears of plugin parameter changes at most. A plugin can send dozens at once (Studio Instrument
 * Collection reports about 60 values a second after it loads), and each store write re-renders the knobs.
 */
const PARAMS_FLUSH_MS = 50
const paramsDirty = new Set<string>()
let paramsTimer: ReturnType<typeof setTimeout> | undefined

const sameKnobs = (a: PluginKnobs | undefined, b: PluginKnobs) => JSON.stringify(a) === JSON.stringify(b)

function paramsChanged(channelId: string) {
  paramsDirty.add(channelId)
  paramsTimer ??= setTimeout(flushParams, PARAMS_FLUSH_MS)
}

/** Writes the knob summary of every channel that changed, and only when what the screen shows changed. */
function flushParams() {
  paramsTimer = undefined
  const current = get().pluginParams
  let next = current
  for (const channelId of paramsDirty) {
    const list = rack?.paramsOf(channelId)
    if (!list) {
      if (channelId in next) {
        const { [channelId]: _, ...others } = next
        next = others
      }
      continue
    }
    const summary = knobSummary(list.program, list.params)
    if (!sameKnobs(next[channelId], summary)) next = { ...next, [channelId]: summary }
  }
  paramsDirty.clear()
  if (next !== current) set({ pluginParams: next })
}

/**
 * Sets a parameter of a channel's plugin from a knob. The store takes the value at once, so the next turn of a fast
 * knob starts from it; the plugin's text for it follows with the helper's echo.
 */
export function setPluginParam(channelId: string, id: number, value: number) {
  rack?.param(channelId, id, value)
  const summary = get().pluginParams[channelId]
  if (!summary) return
  const knobs = summary.knobs.map((knob) => (knob && knob.id === id ? { ...knob, value } : knob))
  set({ pluginParams: { ...get().pluginParams, [channelId]: { ...summary, knobs } } })
}

/** Gives the live engine its plugin rack, in the desktop app only, and keeps it in step with the tracks. */
export function attachPlugins(engine: Engine, ctx: AudioContext) {
  const plugins = bridge()
  if (!plugins || rack) return
  rack = new PluginRack(
    ctx,
    plugins,
    engine.channelInput,
    (editors, open) => set({ pluginEditors: editors, pluginsOpen: open }),
    (sound, error) => {
      const { [sound]: _, ...others } = get().pluginFailures
      set({ pluginFailures: error === null ? others : { ...others, [sound]: failureMessage(error) } })
    },
    (channelId, sound) => pluginStateFor(get().pluginStates, channelId, sound),
    (channelId, sound, state) => {
      // A report from a channel that has since moved to another sound is stale.
      if (pluginChannels(get()).get(channelId) !== sound || pluginStateFor(get().pluginStates, channelId, sound) === state) return
      set({ pluginStates: withPluginState(get().pluginStates, channelId, sound, state) })
    },
    paramsChanged,
  )
  engine.plugins = rack
  rack.sync(pluginChannels(get()))
  rack.tempo(get().bpm)
  useStore.subscribe((state, previous) => {
    if (state.tracks !== previous.tracks || state.groove !== previous.groove || state.plugins !== previous.plugins) {
      const channels = pluginChannels(state)
      rack?.sync(channels)
      // A layer that leaves a plugin leaves its sound of it behind.
      const kept = keepPluginStates(state.pluginStates, channels)
      if (kept !== state.pluginStates) set({ pluginStates: kept })
    }
    if (state.bpm !== previous.bpm) rack?.tempo(state.bpm)
  })
}

/** Opens the plugin's own window for a channel playing one. */
export const openPluginEditor = (channelId: string) => rack?.editor(channelId)

/** Reads every open plugin's state into the store, for plugins that change their sound without saying so. */
export const capturePluginStates = async () => {
  await rack?.captureStates()
}

/** Opens every plugin again from the states in the store, after a song replaced them. */
export const reopenPlugins = () => rack?.reopen(pluginChannels(get()))

/** Renders a channel's plugin silently, from the state that channel's plugin has now (see `renderPluginOffline`). */
export async function renderChannelOffline(channelId: string, sound: string, sampleRate: number, notes: OfflineNote[], frames: number) {
  const plugins = bridge()
  if (!plugins) return { error: 'no plugin host' }
  return renderPluginOffline(plugins, sound, pluginStateFor(get().pluginStates, channelId, sound), sampleRate, notes, frames)
}
