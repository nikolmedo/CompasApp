export type MidiEvent =
  | { type: 'noteon' | 'noteoff'; channel: number; note: number; velocity: number }
  | { type: 'cc'; channel: number; controller: number; value: number }
  | { type: 'pc'; channel: number; program: number }
  | { type: 'pitchbend'; channel: number; value: number }
  | { type: 'pressure'; channel: number; note: number | null; value: number }
  | { type: 'clock' | 'start' | 'stop' | 'continue' }

/** Decodes one MIDI message. Channels are 1-16. Returns null for anything unhandled. */
export function parseMidi(data: ArrayLike<number>): MidiEvent | null {
  const status = data[0]
  if (status === 0xf8) return { type: 'clock' }
  if (status === 0xfa) return { type: 'start' }
  if (status === 0xfb) return { type: 'continue' }
  if (status === 0xfc) return { type: 'stop' }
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

export type PortRole = 'performance' | 'control' | 'din'

/**
 * The MPK mini IV exposes five ports: 1 carries what you play, 2-4 carry the
 * interface/transport controls, 5 is the DIN output. Windows names the extra
 * ports "MIDIIN2 (...)", macOS uses the descriptive names from the manual.
 */
export function portRole(name: string): PortRole {
  if (/\bdin\b|MIDIIN5|MIDIOUT5|port 5/i.test(name)) return 'din'
  if (/daw|plugin|software control|MIDIIN[2-4]|MIDIOUT[2-4]|port [2-4]/i.test(name)) return 'control'
  return 'performance'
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
  /** Note numbers of the 16 pads: bank A is 0-7, bank B is 8-15. */
  padNotes: number[]
  padChannel: number
  /** Controller numbers pads send in CC# mode, same order as padNotes. */
  padCCs: number[]
  knobCCs: number[]
  knobMode: 'Abs' | 'Rel'
  actions: Partial<Record<ActionId, Binding>>
}

/**
 * Starting point only. The User Guide v1.1 does not publish default note or CC
 * numbers, so these follow the earlier MPK mini layout and are meant to be
 * corrected with MIDI learn against the real device.
 */
export const DEFAULT_MAPPING: Mapping = {
  padNotes: [36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51],
  padChannel: 10,
  padCCs: [16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31],
  knobCCs: [70, 71, 72, 73, 74, 75, 76, 77],
  knobMode: 'Abs',
  actions: {},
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

/** Relative knobs send two's complement: 1..63 clockwise, 127..65 counter-clockwise. */
export const relativeDelta = (value: number) => (value > 64 ? value - 128 : value)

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
      const knob = mapping.knobCCs.indexOf(event.controller)
      if (knob >= 0) {
        const relative = mapping.knobMode === 'Rel'
        return { target: 'knob', index: knob, value: relative ? relativeDelta(event.value) : event.value, relative }
      }
      if (role !== 'performance') return null
      if (event.controller === 1) return { target: 'mod', value: event.value }
      if (event.controller === 64) return { target: 'sustain', on: event.value >= 64 }
      const padCC = event.channel === mapping.padChannel ? mapping.padCCs.indexOf(event.controller) : -1
      if (padCC >= 0) return { target: 'pad', index: padCC, on: event.value > 0, velocity: event.value }
      return null
    }
    case 'pc': {
      const action = findAction(mapping, 'pc', event.channel, event.program, role)
      if (action) return { target: 'action', id: action }
      return role === 'performance' ? { target: 'program', program: event.program } : null
    }
    case 'pitchbend':
      return role === 'performance' ? { target: 'pitchbend', value: event.value / 8192 } : null
    case 'pressure': {
      if (role !== 'performance') return null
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
    default:
      return event.type
  }
}
