export type MidiEvent =
  | { type: 'noteon' | 'noteoff'; channel: number; note: number; velocity: number }
  | { type: 'cc'; channel: number; controller: number; value: number }
  | { type: 'pc'; channel: number; program: number }
  | { type: 'pitchbend'; channel: number; value: number }
  | { type: 'pressure'; channel: number; note: number | null; value: number }
  | { type: 'clock' | 'start' | 'stop' | 'continue' }
  /** Song Position Pointer: where a following transport continues from, in sixteenths since the song start. */
  | { type: 'position'; sixteenths: number }

/** Decodes one MIDI message. Channels are 1-16. Returns null for anything unhandled. */
export function parseMidi(data: ArrayLike<number>): MidiEvent | null {
  const status = data[0]
  if (status === 0xf8) return { type: 'clock' }
  if (status === 0xfa) return { type: 'start' }
  if (status === 0xfb) return { type: 'continue' }
  if (status === 0xfc) return { type: 'stop' }
  // A pointer without both data bytes is not a position: read as 0 it would jump the song to its start.
  if (status === 0xf2) return data.length < 3 ? null : { type: 'position', sixteenths: ((data[1] ?? 0) & 0x7f) | (((data[2] ?? 0) & 0x7f) << 7) }
  if (status >= 0xf0) return null
  const channel = (status & 0x0f) + 1
  const d1 = data[1] ?? 0
  const d2 = data[2] ?? 0
  switch (status & 0xf0) {
    case 0x90:
      return { type: d2 > 0 ? 'noteon' : 'noteoff', channel, note: d1, velocity: d2 }
    case 0x80:
      return { type: 'noteoff', channel, note: d1, velocity: 0 }
    case 0xb0:
      return { type: 'cc', channel, controller: d1, value: d2 }
    case 0xc0:
      return { type: 'pc', channel, program: d1 }
    case 0xe0:
      return { type: 'pitchbend', channel, value: ((d2 << 7) | d1) - 8192 }
    case 0xa0:
      return { type: 'pressure', channel, note: d1, value: d2 }
    case 0xd0:
      return { type: 'pressure', channel, note: null, value: d1 }
    default:
      return null
  }
}

/**
 * OPEN MPK4 (open firmware for the MPK mini 4) shows one port, "MIDI Port" under the product "OPEN MPK4". It does not
 * answer the screen, pad light or device report SysEx, so the app only plays and records with it. Unverified on a device.
 */
export const isOpenMpk4 = (name: string) => /open mpk4/i.test(name)

export type PortRole = 'performance' | 'control' | 'din'

/**
 * The MPK mini IV exposes five ports: 1 carries what you play, 2-4 carry the
 * interface/transport controls, 5 is the DIN output. Windows names the extra
 * ports "MIDIIN2 (...)", macOS uses the descriptive names from the manual.
 */
export function portRole(name: string): PortRole {
  if (isOpenMpk4(name)) return 'performance'
  if (/\bdin\b|MIDIIN5|MIDIOUT5|port 5/i.test(name)) return 'din'
  if (/daw|plugin|software control|MIDIIN[2-4]|MIDIOUT[2-4]|port [2-4]/i.test(name)) return 'control'
  return 'performance'
}

/**
 * The output the MPK's screen and pad lights are drawn through: its DAW port, "MIDIOUT2 (MPK mini IV)" on Windows
 * and "MPK mini IV DAW Port" on macOS. Another controller's DAW port must never get the MPK's SysEx.
 */
export function isScreenPort(name: string): boolean {
  return !isOpenMpk4(name) && /MIDIOUT2|daw/i.test(name) && /mpk/i.test(name)
}

export const ACTIONS = [
  'play',
  'record',
  'overdub',
  'loop',
  'undo',
  'redo',
  'tapTempo',
  'metronome',
  'quantize',
  'bank',
  'noteRepeat',
  'fullLevel',
] as const
export type ActionId = (typeof ACTIONS)[number]

/** A control identified by the message it sends. `role` separates the performance port from the control ports. */
export interface Binding {
  kind: 'note' | 'cc' | 'pc'
  channel: number
  number: number
  role: PortRole
}

export interface Mapping {
  /** Bumped when the defaults change, so a saved mapping built on old guesses is replaced. */
  version: number
  /** Note numbers of the 16 pads: bank A is 0-7, bank B is 8-15. */
  padNotes: number[]
  padChannel: number
  /** Controller numbers pads send in CC# mode, same order as padNotes. */
  padCCs: number[]
  knobCCs: number[]
  knobMode: 'Abs' | 'Rel'
  actions: Partial<Record<ActionId, Binding>>
}

export const MAPPING_VERSION = 2

/**
 * What the MPK mini IV sends in DAW mode, taken from Akai's own control scripts
 * for FL Studio and Ableton Live (the User Guide does not list these numbers).
 * All of it arrives on the control ports, channel 1, as CC with 127 on press.
 */
export const DAW = { encoderPush: 13, encoder: 14, shift: 17, firstKnob: 24, minus: 80, plus: 81 } as const

const control = (number: number): Binding => ({ kind: 'cc', channel: 1, number, role: 'control' })

export const DEFAULT_MAPPING: Mapping = {
  version: MAPPING_VERSION,
  padNotes: [36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51],
  padChannel: 10,
  padCCs: [16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31],
  // Endless knobs: relative two's complement on CC 24-31.
  knobCCs: [24, 25, 26, 27, 28, 29, 30, 31],
  knobMode: 'Rel',
  actions: { undo: control(73), loop: control(74), play: control(76), record: control(77), overdub: control(78), tapTempo: control(82) },
}

export type Resolved =
  | { target: 'pad'; index: number; on: boolean; velocity: number }
  | { target: 'padPressure'; index: number | null; value: number }
  | { target: 'key'; note: number; on: boolean; velocity: number }
  | { target: 'knob'; index: number; value: number; relative: boolean }
  | { target: 'action'; id: ActionId }
  | { target: 'pitchbend'; value: number }
  | { target: 'mod'; value: number }
  | { target: 'sustain'; on: boolean }
  | { target: 'program'; program: number }
  | { target: 'transport'; kind: 'clock' | 'start' | 'stop' | 'continue' }
  | { target: 'position'; sixteenths: number }
  | { target: 'shift'; on: boolean }
  | { target: 'encoder'; delta: number }
  | { target: 'encoderPush' }
  | { target: 'step'; direction: -1 | 1 }

/** Relative knobs send two's complement: 1..63 clockwise, 127..64 counter-clockwise. */
export const relativeDelta = (value: number) => (value >= 64 ? value - 128 : value)

function matches(binding: Binding, kind: Binding['kind'], channel: number, number: number, role: PortRole) {
  return binding.kind === kind && binding.channel === channel && binding.number === number && binding.role === role
}

function findAction(mapping: Mapping, kind: Binding['kind'], channel: number, number: number, role: PortRole) {
  return ACTIONS.find((id) => {
    const binding = mapping.actions[id]
    return binding !== undefined && matches(binding, kind, channel, number, role)
  })
}

/** Turns a MIDI event into what it means for the app, or null when it means nothing. */
export function resolve(event: MidiEvent, role: PortRole, mapping: Mapping): Resolved | null {
  switch (event.type) {
    case 'clock':
    case 'start':
    case 'stop':
    case 'continue':
      return { target: 'transport', kind: event.type }
    case 'position':
      return { target: 'position', sixteenths: event.sixteenths }
    case 'noteon':
    case 'noteoff': {
      const on = event.type === 'noteon'
      const action = findAction(mapping, 'note', event.channel, event.note, role)
      if (action) return on ? { target: 'action', id: action } : null
      if (role !== 'performance') return null
      const pad = event.channel === mapping.padChannel ? mapping.padNotes.indexOf(event.note) : -1
      if (pad >= 0) return { target: 'pad', index: pad, on, velocity: event.velocity }
      return { target: 'key', note: event.note, on, velocity: event.velocity }
    }
    case 'cc': {
      const action = findAction(mapping, 'cc', event.channel, event.controller, role)
      if (action) return event.value > 0 ? { target: 'action', id: action } : null
      // Pads in CC# mode share numbers with the knobs, so the pad channel is checked first.
      const padCC = role === 'performance' && event.channel === mapping.padChannel ? mapping.padCCs.indexOf(event.controller) : -1
      if (padCC >= 0) return { target: 'pad', index: padCC, on: event.value > 0, velocity: event.value }
      if (role === 'control' && event.channel === 1) {
        if (event.controller === DAW.shift) return { target: 'shift', on: event.value === 127 }
        if (event.controller === DAW.encoder) return { target: 'encoder', delta: relativeDelta(event.value) }
        if (event.controller === DAW.encoderPush) return event.value === 127 ? { target: 'encoderPush' } : null
        if (event.controller === DAW.minus) return event.value === 127 ? { target: 'step', direction: -1 } : null
        if (event.controller === DAW.plus) return event.value === 127 ? { target: 'step', direction: 1 } : null
      }
      // The DIN port repeats some messages; a relative knob read there too would turn twice.
      const knob = role === 'din' ? -1 : mapping.knobCCs.indexOf(event.controller)
      if (knob >= 0) {
        const relative = mapping.knobMode === 'Rel'
        return { target: 'knob', index: knob, value: relative ? relativeDelta(event.value) : event.value, relative }
      }
      if (role !== 'performance') return null
      if (event.controller === 1) return { target: 'mod', value: event.value }
      if (event.controller === 64) return { target: 'sustain', on: event.value >= 64 }
      return null
    }
    case 'pc': {
      const action = findAction(mapping, 'pc', event.channel, event.program, role)
      if (action) return { target: 'action', id: action }
      // Only pads in Prog Chng mode send program changes, always on the pad channel.
      return role === 'performance' && event.channel === mapping.padChannel ? { target: 'program', program: event.program } : null
    }
    case 'pitchbend':
      return role === 'performance' ? { target: 'pitchbend', value: event.value / 8192 } : null
    case 'pressure': {
      if (role !== 'performance' || event.channel !== mapping.padChannel) return null
      const index = event.note === null ? null : mapping.padNotes.indexOf(event.note)
      if (index === -1) return null
      return { target: 'padPressure', index, value: event.value }
    }
  }
}

/** The binding MIDI learn stores for an incoming event, or null if it cannot be bound. */
export function bindingFrom(event: MidiEvent, role: PortRole): Binding | null {
  if (event.type === 'noteon') return { kind: 'note', channel: event.channel, number: event.note, role }
  if (event.type === 'cc') return { kind: 'cc', channel: event.channel, number: event.controller, role }
  if (event.type === 'pc') return { kind: 'pc', channel: event.channel, number: event.program, role }
  return null
}

export type LearnTarget =
  | { type: 'pad'; index: number }
  | { type: 'knob'; index: number }
  | { type: 'action'; id: ActionId }

const sameBinding = (a: Binding | undefined, b: Binding) =>
  a !== undefined && a.kind === b.kind && a.channel === b.channel && a.number === b.number && a.role === b.role

/**
 * One MIDI-learn step: stores what the touched control sends and names the next
 * target, so a row of pads or knobs is learned in one pass. Returns null when the
 * event should be ignored. A turning knob or a held pad keeps sending the message
 * that was just learned, so anything already assigned earlier in the pass is skipped.
 */
export function learnStep(
  mapping: Mapping,
  target: LearnTarget,
  event: MidiEvent,
  role: PortRole,
): { mapping: Mapping; next: LearnTarget | null } | null {
  const next = structuredClone(mapping)
  if (target.type === 'pad') {
    if (event.type === 'noteon') {
      if (mapping.padNotes.slice(0, target.index).includes(event.note)) return null
      next.padNotes[target.index] = event.note
      next.padChannel = event.channel
    } else if (event.type === 'cc' && event.value > 0) {
      if (mapping.padCCs.slice(0, target.index).includes(event.controller)) return null
      next.padCCs[target.index] = event.controller
    } else return null
    return { mapping: next, next: target.index < 15 ? { type: 'pad', index: target.index + 1 } : null }
  }
  if (target.type === 'knob') {
    if (event.type !== 'cc' || mapping.knobCCs.slice(0, target.index).includes(event.controller)) return null
    next.knobCCs[target.index] = event.controller
    return { mapping: next, next: target.index < 7 ? { type: 'knob', index: target.index + 1 } : null }
  }
  // A button's release (CC value 0) is not a press.
  if (event.type === 'cc' && event.value === 0) return null
  const binding = bindingFrom(event, role)
  const position = ACTIONS.indexOf(target.id)
  if (!binding || ACTIONS.slice(0, position).some((id) => sameBinding(mapping.actions[id], binding))) return null
  next.actions[target.id] = binding
  const following = ACTIONS[position + 1]
  return { mapping: next, next: following ? { type: 'action', id: following } : null }
}

export function describeEvent(event: MidiEvent): string {
  switch (event.type) {
    case 'noteon':
    case 'noteoff':
      return `${event.type === 'noteon' ? 'Note On ' : 'Note Off'} ch${event.channel} #${event.note} vel ${event.velocity}`
    case 'cc':
      return `CC       ch${event.channel} #${event.controller} = ${event.value}`
    case 'pc':
      return `Program  ch${event.channel} #${event.program}`
    case 'pitchbend':
      return `Bend     ch${event.channel} ${event.value}`
    case 'pressure':
      return `Pressure ch${event.channel} ${event.note === null ? 'channel' : `#${event.note}`} = ${event.value}`
    case 'position':
      return `Position ${event.sixteenths} sixteenths`
    default:
      return event.type
  }
}

/**
 * The keyboard has 25 keys and the octave buttons are not sent to the computer,
 * so the octave is read from the notes themselves: the smallest move from the
 * current octave that puts the note back inside the 25-key window.
 */
export function inferOctave(note: number, current: number, lowestKey = 48): number {
  const low = lowestKey + current * 12
  if (note < low) return Math.max(-4, current - Math.ceil((low - note) / 12))
  if (note > low + 24) return Math.min(4, current + Math.ceil((note - low - 24) / 12))
  return current
}

/** Tempo from the times (ms) of consecutive MIDI clock pulses, 24 per beat. Null until there are enough. */
export function clockBpm(pulseTimes: number[]): number | null {
  if (pulseTimes.length < 25) return null
  const span = pulseTimes[pulseTimes.length - 1] - pulseTimes[pulseTimes.length - 25]
  return span > 0 ? 60_000 / span : null
}

/** SysEx reports the MPK mini IV sends on its control ports when a setting changes on the device. */
export const SYSEX = { padPlayMode: 0x2a, padBank: 0x3a, keybedOctave: 0x3b, deviceParameters: 0x6a } as const
/** Pad modes in the order the device numbers them (SHIFT + PAD 4, 2, 3). */
export const PAD_MODES = ['Notes', 'Prog Chng', 'CC#'] as const
export type PadMode = (typeof PAD_MODES)[number]
/** Parameter ids inside a `deviceParameters` report, as captured from the device. */
export const DEVICE_PARAM = { scale: 0x21, chord: 0x25 } as const

export interface AkaiSysex {
  id: number
  payload: number[]
}

/** Splits an MPK mini IV SysEx message: F0 47 00 5D, message id, two-byte length, payload, F7. */
export function parseAkaiSysex(data: ArrayLike<number>): AkaiSysex | null {
  if (data.length < 8 || data[0] !== 0xf0 || data[1] !== 0x47 || data[2] !== 0x00 || data[3] !== 0x5d) return null
  const length = (data[5] << 7) | data[6]
  if (data.length < 7 + length) return null
  return { id: data[4], payload: Array.from({ length }, (_, i) => data[7 + i]) }
}

/** Universal SysEx identity request to every device: the only message outside Akai's frame the app sends. */
export const IDENTITY_REQUEST = [0xf0, 0x7e, 0x7f, 0x06, 0x01, 0xf7]

export interface DeviceIdentity {
  manufacturer: number
  family: number
  model: number
  /** The four version bytes as the device sends them. */
  version: number[]
}

/**
 * Reads a universal identity reply: F0 7E <device> 06 02 <manufacturer> <family 2> <model 2> <version 4> ... F7.
 * Akai's manufacturer id is 0x47. Whatever follows the version (the serial) is ignored. Null for anything else.
 */
export function parseIdentityReply(data: ArrayLike<number>): DeviceIdentity | null {
  if (data.length < 15 || data[0] !== 0xf0 || data[1] !== 0x7e || data[3] !== 0x06 || data[4] !== 0x02) return null
  if (data[data.length - 1] !== 0xf7) return null
  for (let i = 1; i < data.length - 1; i++) if (data[i] > 0x7f) return null
  return {
    manufacturer: data[5],
    family: data[6] | (data[7] << 7),
    model: data[8] | (data[9] << 7),
    version: [data[10], data[11], data[12], data[13]],
  }
}

/** The version bytes as text, dotted ("40.4.0.7"); the device's own numbering, not interpreted. */
export const identityVersion = (identity: DeviceIdentity) => identity.version.join('.')

export type DeviceReport =
  | { kind: 'bank'; bank: number }
  /** Raw octave value; the device counts from a centre the caller calibrates (see `octaveFromReport`). */
  | { kind: 'octave'; value: number }
  | { kind: 'parameter'; parameter: number; value: number }
  | { kind: 'padMode'; mode: PadMode }

export function readDeviceReport(message: AkaiSysex): DeviceReport | null {
  const { id, payload } = message
  if (id === SYSEX.padPlayMode && payload.length === 1 && payload[0] < PAD_MODES.length) return { kind: 'padMode', mode: PAD_MODES[payload[0]] }
  if (id === SYSEX.padBank && payload.length === 1) return { kind: 'bank', bank: payload[0] ? 1 : 0 }
  if (id === SYSEX.keybedOctave && payload.length === 1) return { kind: 'octave', value: payload[0] }
  if (id === SYSEX.deviceParameters && payload.length === 3) return { kind: 'parameter', parameter: payload[1], value: payload[2] }
  return null
}

/** Octave -4..4 from the reported value, given which value means octave 0. */
export const octaveFromReport = (value: number, centre: number) => Math.min(4, Math.max(-4, value - centre))
