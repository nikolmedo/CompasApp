/**
 * Third-party VST3 instruments next to the app's own sounds: how a plugin is named as a track sound, and which
 * library tabs the sound picker shows.
 */

/** Which sounds the pickers offer: the app's own, the installed plugins, or both in two tabs. */
export type Library = 'own' | 'external' | 'both'
export type SoundTab = 'own' | 'external'

export const LIBRARIES: readonly Library[] = ['both', 'own', 'external']

/** An installed instrument plugin as the main process lists it. `id` is its 32-digit VST3 class id. */
export interface PluginInfo {
  id: string
  name: string
  vendor: string
}

const PREFIX = 'vst3:'
const CLASS_ID = /^[0-9A-F]{32}$/

export const isLibrary = (value: unknown): value is Library => value === 'own' || value === 'external' || value === 'both'

/** The sound id a track stores for a plugin. Plain sound ids never contain a colon, so the two cannot clash. */
export const pluginSound = (id: string) => `${PREFIX}${id}`

export const isPluginSound = (sound: string) => sound.startsWith(PREFIX)

/** The plugin class id inside a sound id, or null when the sound is one of the app's own or malformed. */
export function pluginIdOf(sound: string): string | null {
  if (!isPluginSound(sound)) return null
  const id = sound.slice(PREFIX.length)
  return CLASS_ID.test(id) ? id : null
}

/**
 * The tabs the instrument picker shows. Both libraries get a tab each only when there is something external to
 * show; a single library is shown alone, even when it is empty, so the picker can say why.
 */
export function pickerTabs(library: Library, pluginCount: number): SoundTab[] {
  if (library === 'own') return ['own']
  if (library === 'external') return ['external']
  return pluginCount > 0 ? ['own', 'external'] : ['own']
}

/** The tab a picker opens on: the one holding the current sound when it is shown, else the first. */
export function openingTab(tabs: readonly SoundTab[], currentSound: string): SoundTab {
  const home: SoundTab = isPluginSound(currentSound) ? 'external' : 'own'
  return tabs.includes(home) ? home : tabs[0]
}

/** The plugin a sound refers to, when it is installed. */
export function pluginOf(sound: string, plugins: readonly PluginInfo[]): PluginInfo | undefined {
  const id = pluginIdOf(sound)
  return id ? plugins.find((plugin) => plugin.id === id) : undefined
}

/** The sounds the encoder steps through on a layer: the app's own first, then the plugins, as the setting shows them. */
export function soundChoices(library: Library, own: readonly string[], plugins: readonly PluginInfo[]): string[] {
  const tabs = pickerTabs(library, plugins.length)
  return [...(tabs.includes('own') ? own : []), ...(tabs.includes('external') ? plugins.map((plugin) => pluginSound(plugin.id)) : [])]
}

/** The first note the MPK pads send (pad 1, bank A); a plugin on the pads hears pad `i` as this note plus `i`. */
export const FIRST_PAD_NOTE = 36
/** How long a pad hit holds its note on a plugin: drum plugins play one-shots, some choke on the note-off. */
export const DRUM_GATE_SECONDS = 0.2

export const drumNote = (pad: number) => FIRST_PAD_NOTE + pad

export type PluginFailure = 'pluginCrashed' | 'pluginTimedOut' | 'pluginFailed'

/**
 * The message for a plugin the host could not open, from the reason electron/plugins.cjs gives. Only a crash and a
 * hang tell the user something to do (search again, or leave that plugin); every other reason reads the same.
 */
export function failureMessage(error: string): PluginFailure {
  if (error === 'crashed') return 'pluginCrashed'
  if (error === 'timed out') return 'pluginTimedOut'
  return 'pluginFailed'
}

/**
 * The longest plugin state kept, in base64 characters, as `MAX_STATE_CHARS` in electron/vst.cjs: about 3 MB. A
 * plugin whose state is larger (one that keeps its samples in it) opens with its default sound.
 */
export const MAX_STATE_CHARS = 4 * 1024 * 1024
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/
const MAX_CHANNEL_ID = 64

/**
 * Each engine channel's plugin state, so every layer keeps its own sound of a plugin: two layers on one plugin are
 * two instances, each opened from its own state. A state belongs to the plugin it was read from.
 */
export type PluginStates = Record<string, { sound: string; state: string }>

const isState = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= MAX_STATE_CHARS && value.length % 4 === 0 && BASE64.test(value)

/** The state a channel's plugin last had, when the channel still plays that plugin. */
export function pluginStateFor(states: PluginStates, channelId: string, sound: string): string | undefined {
  const entry = states[channelId]
  return entry && entry.sound === sound ? entry.state : undefined
}

export const withPluginState = (states: PluginStates, channelId: string, sound: string, state: string): PluginStates => ({
  ...states,
  [channelId]: { sound, state },
})

/** Only the states of channels that still play their plugin (`channels`: channel id -> plugin sound). */
export function keepPluginStates(states: PluginStates, channels: ReadonlyMap<string, string>): PluginStates {
  const kept = Object.entries(states).filter(([channelId, entry]) => channels.get(channelId) === entry.sound)
  return kept.length === Object.keys(states).length ? states : Object.fromEntries(kept)
}

/** The well-formed states of a save or a song file; anything else is dropped and those layers open with defaults. */
export function validPluginStates(raw: unknown): PluginStates {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const states: PluginStates = {}
  for (const [channelId, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (channelId.length > MAX_CHANNEL_ID || !entry || typeof entry !== 'object') continue
    const { sound, state } = entry as { sound?: unknown; state?: unknown }
    if (typeof sound === 'string' && pluginIdOf(sound) && isState(state)) states[channelId] = { sound, state }
  }
  return states
}
