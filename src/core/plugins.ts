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
