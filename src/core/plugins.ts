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

/** One parameter of a plugin instance, as the helper's `params` lists it (checked by electron/vst.cjs `paramEvent`). */
export interface PluginParam {
  id: number
  title: string
  shortTitle: string
  units: string
  /** 0 for a continuous parameter, else the number of steps between its first and last value. */
  steps: number
  default: number
  value: number
  /** The plugin's own display text for the current value. */
  text: string
  automate: boolean
  hidden: boolean
  readOnly: boolean
  program: boolean
  list: boolean
  bypass: boolean
}

/** What the knobs and the screen show of a parameter on a knob. */
export type KnobParam = Pick<PluginParam, 'id' | 'title' | 'shortTitle' | 'steps' | 'default' | 'value' | 'text'>

/** A channel's plugin as the knobs and the layer name see it: its selected program and the parameter on each knob. */
export interface PluginKnobs {
  program: string | null
  knobs: (KnobParam | null)[]
}

/** Parameters the knobs may take: ones the plugin lets a host automate, that it shows, and that are not its program or bypass. */
export const isEditableParam = (param: PluginParam) => param.automate && !param.hidden && !param.readOnly && !param.program && !param.bypass

// Knob positions, as KNOBS in state/store.ts orders them.
const KNOB_COUNT = 8
const PLUGIN_KNOBS = 4
const REVERB_KNOB = 4
const DELAY_KNOB = 5
const REVERB_TITLE = /reverb|verb|room/i
const DELAY_TITLE = /delay|echo/i
// AIR's instruments (Studio Instrument Collection) give a host only eight macros, and their panels put Delay and
// Reverb on the last two. A plugin that names neither gets those two on the knobs; on another layout they may be
// other controls, a trade the user chose over picking a parameter per knob.
const REVERB_MACRO = /\bmacro\s*8$/i
const DELAY_MACRO = /\bmacro\s*7$/i

/**
 * The parameter each knob drives on a plugin, by knob index, or null where the knob keeps its app meaning. Tone,
 * Resonance, Attack and Release act only on the app's own voices, so on a plugin they take its first four editable
 * parameters in the plugin's order. Reverb and Delay take the plugin's own reverb or delay when it has one, else its
 * Macro 8 and Macro 7 under those names, so the effect is not doubled by the app's send. The volume knobs always
 * stay the app's.
 */
export function knobParams(params: readonly PluginParam[]): (PluginParam | null)[] {
  const editable = params.filter(isEditableParam)
  const titled = (pattern: RegExp) => editable.find((param) => pattern.test(param.title) || pattern.test(param.shortTitle)) ?? null
  const macro = (pattern: RegExp, title: string) => {
    const found = editable.find((param) => pattern.test(param.title.trim()))
    return found ? { ...found, title, shortTitle: title } : null
  }
  const reverb = titled(REVERB_TITLE) ?? macro(REVERB_MACRO, 'Reverb')
  const delay = titled(DELAY_TITLE) ?? macro(DELAY_MACRO, 'Delay')
  // A parameter on the Reverb or Delay knob is not also one of the first four, so no two knobs fight over it.
  const rest = editable.filter((param) => param.id !== reverb?.id && param.id !== delay?.id)
  const knobs: (PluginParam | null)[] = Array.from({ length: KNOB_COUNT }, (_, index) => (index < PLUGIN_KNOBS ? rest[index] ?? null : null))
  knobs[REVERB_KNOB] = reverb
  knobs[DELAY_KNOB] = delay
  return knobs
}

export function knobSummary(program: string | null, params: readonly PluginParam[]): PluginKnobs {
  return {
    program,
    knobs: knobParams(params).map((param) =>
      param && { id: param.id, title: param.title, shortTitle: param.shortTitle, steps: param.steps, default: param.default, value: param.value, text: param.text },
    ),
  }
}

/**
 * A knob's name for a parameter. Plugins put a section before every control's title ("Keys - Macro 1") and often cut
 * the short title to the same few letters for all of them ("Keys - M"), so the title without its section is clearer.
 */
export function paramLabel(param: Pick<PluginParam, 'title' | 'shortTitle'>): string {
  const title = param.title.trim()
  return title.replace(/^[^-–]{1,24}\s[-–]\s+/, '') || title || param.shortTitle.trim()
}

/** A value on one of a stepped parameter's entries, so a turn neither sticks between two nor skips one. */
export function quantizeParam(value: number, steps: number): number {
  const clamped = Math.min(1, Math.max(0, value))
  return steps > 0 ? Math.round(clamped * steps) / steps : clamped
}

/** The list with one parameter's value and text replaced; the same list when the plugin has no such parameter. */
export function withParamValue(params: readonly PluginParam[], id: number, value: number, text: string): PluginParam[] {
  const index = params.findIndex((param) => param.id === id)
  if (index < 0) return params as PluginParam[]
  return params.map((param, i) => (i === index ? { ...param, value, text } : param))
}

/** How long after the app sets a parameter an echo with another value counts as one of an older setting. */
export const ECHO_WINDOW_MS = 1000

/**
 * The helper echoes every value the app sets. While a knob turns, echoes of older values arrive after newer ones were
 * sent; applying them would pull the knob back. One that differs from the last value sent shortly before is dropped.
 */
export function staleEcho(sent: { value: number; at: number } | undefined, value: number, now: number): boolean {
  return !!sent && now - sent.at <= ECHO_WINDOW_MS && Math.abs(value - sent.value) > 1e-6
}
