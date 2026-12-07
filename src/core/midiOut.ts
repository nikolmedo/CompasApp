import { portRole } from './mapping'
import { wheelOf, type WheelMode } from './wheelFx'

/** `external` sends only MIDI, the app stays silent on that layer; `both` sends and sounds. */
export const MIDI_OUT_MODES = ['external', 'both'] as const
export type MidiOutMode = (typeof MIDI_OUT_MODES)[number]

/**
 * Where a loop layer or Groove track also sends its notes: an output named by its port name (ids change between
 * sessions and machines, names stay), on a channel 1-16.
 */
export interface MidiOut {
  port: string
  channel: number
  mode: MidiOutMode
}

/** Port names longer than this are not a port any system reports. */
const MAX_PORT_NAME = 128

/** A saved MIDI out, or undefined when it is missing or malformed: a layer then simply has none. */
export function validMidiOut(raw: unknown): MidiOut | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const out = raw as Record<string, unknown>
  if (typeof out.port !== 'string' || !out.port || out.port.length > MAX_PORT_NAME) return undefined
  if (typeof out.channel !== 'number' || !Number.isInteger(out.channel) || out.channel < 1 || out.channel > 16) return undefined
  if (!MIDI_OUT_MODES.includes(out.mode as MidiOutMode)) return undefined
  return { port: out.port, channel: out.channel, mode: out.mode as MidiOutMode }
}

/** Whether the app plays a layer's notes itself. */
export const soundsInApp = (out: MidiOut | undefined) => !out || out.mode === 'both'

/** Whether two settings send to the same port and channel (the mode does not change where a note off must go). */
export const sameMidiOut = (a: MidiOut | undefined, b: MidiOut | undefined) => a === b || (!!a && !!b && a.port === b.port && a.channel === b.channel)

const dataByte = (value: number) => (Number.isFinite(value) ? Math.min(127, Math.max(0, Math.round(value))) : 0)

/** Note on for a velocity 0-1; never velocity 0, which the receiver would read as a note off. */
export function noteOnBytes(channel: number, note: number, velocity: number): number[] {
  return [0x90 | (channel - 1), dataByte(note), Math.max(1, dataByte(velocity * 127))]
}

export function noteOffBytes(channel: number, note: number): number[] {
  return [0x80 | (channel - 1), dataByte(note), 0]
}

/** The outputs a layer may send to: all but the MPK's control ports, which carry its screen, lights and DAW controls. */
export function midiOutPorts<T extends { name: string | null }>(ports: readonly T[]): T[] {
  return ports.filter((port) => portRole(port.name ?? '') !== 'control')
}

/** The connected output a setting names, if any. A song file may name any port, so a control port is never found. */
export function findOutPort<T extends { name: string | null }>(ports: readonly T[], name: string): T | undefined {
  return midiOutPorts(ports).find((port) => port.name === name)
}

/**
 * What a track's effects button shows: the wheel effect when it is not plain modulation, and the MIDI out mode when
 * the track sends to an output (`external` matters most: the app is silent on that track).
 */
export function trackFx(track: { wheel?: WheelMode; midiOut?: MidiOut }): { wheel: WheelMode | null; midi: MidiOutMode | null } {
  const wheel = wheelOf(track)
  return { wheel: wheel === 'mod' ? null : wheel, midi: track.midiOut?.mode ?? null }
}
