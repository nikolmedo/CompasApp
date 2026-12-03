import type { Engine } from '../audio/engine'
import { PluginRack, type PluginBridge, type PluginSnapshot } from '../audio/pluginRack'
import { failureMessage, isPluginSound, keepPluginStates, pluginStateFor, withPluginState } from '../core/plugins'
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
