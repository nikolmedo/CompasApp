import type { Engine } from '../audio/engine'
import { PluginRack, type PluginBridge, type PluginSnapshot } from '../audio/pluginRack'
import { failureMessage, isPluginSound } from '../core/plugins'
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

/** Engine channel id -> plugin sound, for every loop layer and Groove synth track that plays a plugin. */
export function pluginChannels(state: Pick<State, 'tracks' | 'groove'>): Map<string, string> {
  const channels = new Map<string, string>()
  for (const track of state.tracks) if (track.kind === 'keys' && isPluginSound(track.sound)) channels.set(track.id, track.sound)
  for (const track of state.groove.tracks) if (track.kind === 'synth' && isPluginSound(track.sound)) channels.set(`groove:${track.id}`, track.sound)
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
    (channelIds) => set({ pluginEditors: channelIds }),
    (sound, error) => {
      const { [sound]: _, ...others } = get().pluginFailures
      set({ pluginFailures: error === null ? others : { ...others, [sound]: failureMessage(error) } })
    },
  )
  engine.plugins = rack
  rack.sync(pluginChannels(get()))
  rack.tempo(get().bpm)
  useStore.subscribe((state, previous) => {
    if (state.tracks !== previous.tracks || state.groove !== previous.groove || state.plugins !== previous.plugins) rack?.sync(pluginChannels(state))
    if (state.bpm !== previous.bpm) rack?.tempo(state.bpm)
  })
}

/** Opens the plugin's own window for a channel playing one. */
export const openPluginEditor = (channelId: string) => rack?.editor(channelId)
