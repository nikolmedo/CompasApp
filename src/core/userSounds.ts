import type { SampleZone } from './samples'

/**
 * The player's own instruments: SFZ files and Decent Sampler presets, read into the same sample zones the bundled
 * banks use. Only what a looper needs is read (which recording plays which keys and velocities, its pitch, level,
 * loop and release); everything else in those formats is ignored. Sample paths stay relative to the definition file.
 */
export interface ParsedInstrument {
  zones: SampleZone[]
  /** Fade after the key is let go, in seconds: the longest any region asks for. */
  release: number
}

/** Sound ids of the player's own sounds: `user:<path inside the sound folder>`. */
const PREFIX = 'user:'
export const userSound = (id: string) => `${PREFIX}${id}`
export const isUserSound = (sound: string) => sound.startsWith(PREFIX)

const DEFAULT_RELEASE = 0.25
/** A shorter release clicks: SFZ's own default (1 ms) is meant for sounds that end by themselves. */
const MIN_RELEASE = 0.05

const NOTE_NAMES: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }

/** A MIDI note from a number or a name such as c4, C#4 or db4 (c4 = 60, as SFZ counts them). */
export function noteNumber(value: string): number | undefined {
  const text = value.trim()
  if (/^-?\d+$/.test(text)) return Number(text)
  const match = /^([a-g])([#b]?)(-?\d)$/i.exec(text)
  if (!match) return undefined
  const accidental = match[2] === '#' ? 1 : match[2] === 'b' ? -1 : 0
  return (Number(match[3]) + 1) * 12 + NOTE_NAMES[match[1].toLowerCase()] + accidental
}

const clampNote = (note: number) => Math.max(0, Math.min(127, Math.round(note)))
const round3 = (value: number) => Math.round(value * 1000) / 1000
const dbToGain = (db: number) => round3(10 ** (db / 20))
const number = (value: string | undefined) => (value === undefined || value.trim() === '' || !Number.isFinite(Number(value)) ? undefined : Number(value))
const slashes = (path: string) => path.replace(/\\/g, '/')

interface ZoneParts {
  file: string
  root: number
  keys: [number, number]
  vels: [number, number]
  /** Cents the recording must be raised by to sound at its root. */
  shift: number
  gain: number
  loopFrames?: [number, number]
}

function zoneOf(parts: ZoneParts): SampleZone {
  const zone: SampleZone = { file: parts.file, root: parts.root, layer: 0 }
  // `tune` says how far the recording is from its root; a region that raises it is that much flat.
  if (parts.shift) zone.tune = -parts.shift
  zone.keys = parts.keys
  zone.vels = parts.vels
  if (parts.gain !== 1) zone.gain = parts.gain
  if (parts.loopFrames) zone.loopFrames = parts.loopFrames
  return zone
}

/** Opcodes of one header: `name=value`, where a sample path may hold spaces up to the next opcode. */
function opcodes(body: string): Record<string, string> {
  const found: Record<string, string> = {}
  const pattern = /([A-Za-z0-9_]+)=/g
  const starts: { name: string; at: number; value: number }[] = []
  for (let match = pattern.exec(body); match; match = pattern.exec(body)) starts.push({ name: match[1], at: match.index, value: pattern.lastIndex })
  starts.forEach((start, index) => {
    const end = index + 1 < starts.length ? starts[index + 1].at : body.length
    found[start.name.toLowerCase()] = body.slice(start.value, end).trim()
  })
  return found
}

/** Reads an SFZ file's regions. `#include` is not followed; regions it would add are missing. */
export function parseSfz(text: string): ParsedInstrument {
  const defines = new Map<string, string>()
  const lines = text.replace(/\/\*[\s\S]*?\*\//g, ' ').split(/\r?\n/).map((line) => {
    const comment = line.indexOf('//')
    const code = comment >= 0 ? line.slice(0, comment) : line
    const define = /^\s*#define\s+(\$\w+)\s+(.*?)\s*$/.exec(code)
    if (define) {
      defines.set(define[1], define[2])
      return ''
    }
    if (/^\s*#/.test(code)) return ''
    return code.replace(/\$\w+/g, (name) => defines.get(name) ?? name)
  })
  const levels: Record<string, Record<string, string>> = { control: {}, global: {}, master: {}, group: {} }
  const regions: Record<string, string>[] = []
  for (const section of lines.join('\n').split(/<(?=\w+>)/)) {
    const header = /^(\w+)>([\s\S]*)$/.exec(section)
    if (!header) continue
    const name = header[1].toLowerCase()
    const values = opcodes(header[2])
    if (name === 'region') regions.push({ ...levels.global, ...levels.master, ...levels.group, ...values })
    else if (name === 'control') levels.control = { ...levels.control, ...values }
    else if (name === 'global') {
      levels.global = values
      levels.master = {}
      levels.group = {}
    } else if (name === 'master') {
      levels.master = values
      levels.group = {}
    } else if (name === 'group') levels.group = values
  }
  const base = slashes(levels.control.default_path ?? '')
  let release = 0
  const zones: SampleZone[] = []
  for (const region of regions) {
    const sample = region.sample
    // Release triggers sound when a key is let go, which these one-shot zones cannot follow.
    if (!sample || sample.startsWith('*') || region.trigger === 'release' || region.trigger === 'release_key') continue
    const key = region.key !== undefined ? noteNumber(region.key) : undefined
    const root = (region.pitch_keycenter !== undefined ? noteNumber(region.pitch_keycenter) : undefined) ?? key ?? 60
    const lo = (region.lokey !== undefined ? noteNumber(region.lokey) : undefined) ?? key ?? 0
    const hi = (region.hikey !== undefined ? noteNumber(region.hikey) : undefined) ?? key ?? 127
    // A key range below 0 means no key at all: keyswitch and controller-only regions.
    if (hi < 0 || lo > hi) continue
    const mode = region.loop_mode
    const loopStart = number(region.loop_start ?? region.loopstart)
    const loopEnd = number(region.loop_end ?? region.loopend)
    const looped = (mode === 'loop_continuous' || mode === 'loop_sustain') && loopStart !== undefined && loopEnd !== undefined && loopEnd > loopStart
    release = Math.max(release, number(region.ampeg_release) ?? 0)
    zones.push(zoneOf({
      file: base + slashes(sample),
      root: clampNote(root),
      keys: [clampNote(lo), clampNote(hi)],
      vels: [clampNote(number(region.lovel) ?? 0), clampNote(number(region.hivel) ?? 127)],
      shift: (number(region.tune) ?? 0) + (number(region.transpose) ?? 0) * 100,
      gain: dbToGain(number(region.volume) ?? 0),
      loopFrames: looped ? [loopStart, loopEnd] : undefined,
    }))
  }
  return { zones, release: release ? Math.max(MIN_RELEASE, release) : DEFAULT_RELEASE }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const decode = (value: string) =>
  value.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, name: string) =>
    name[0] === '#' ? (codePoint(name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1))) ?? whole) : (ENTITIES[name] ?? whole))

/** A character from a numeric reference, or undefined when the number names none. */
const codePoint = (value: number) => (Number.isInteger(value) && value >= 0 && value <= 0x10ffff ? String.fromCodePoint(value) : undefined)

function attributes(text: string): Record<string, string> {
  const found: Record<string, string> = {}
  for (const match of text.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) found[match[1]] = decode(match[2] ?? match[3])
  return found
}

/** A Decent Sampler volume: decibels when it says dB, else a linear gain. */
function volumeOf(value: string | undefined): number {
  if (value === undefined) return 1
  const db = /^\s*(-?[\d.]+)\s*db\s*$/i.exec(value)
  if (db) return dbToGain(Number(db[1]))
  return number(value) ?? 1
}

/** Reads a Decent Sampler preset (`.dspreset`, XML): its samples, with attributes inherited from `groups` and `group`. */
export function parseDecentSampler(text: string): ParsedInstrument {
  const body = text.replace(/<!--[\s\S]*?-->/g, '')
  let groups: Record<string, string> = {}
  let group: Record<string, string> = {}
  let release = 0
  const zones: SampleZone[] = []
  for (const match of body.matchAll(/<(\/?)(groups|group|sample)\b([^>]*?)\/?>/gi)) {
    const [, closing, tag, rest] = match
    const name = tag.toLowerCase()
    if (closing) {
      if (name === 'group') group = {}
      if (name === 'groups') groups = {}
      continue
    }
    const own = attributes(rest)
    if (name === 'groups') groups = own
    else if (name === 'group') group = own
    else {
      const values = { ...groups, ...group, ...own }
      if (!values.path) continue
      const root = number(values.rootNote) ?? 60
      const looped = values.loopEnabled === 'true' && number(values.loopStart) !== undefined && number(values.loopEnd)! > number(values.loopStart)!
      release = Math.max(release, number(values.release) ?? 0)
      // Volume multiplies down the tree in Decent Sampler, but the nearest one given is what presets mean in practice.
      const volume = own.volume ?? group.volume ?? groups.volume
      zones.push(zoneOf({
        file: slashes(values.path),
        root: clampNote(root),
        keys: [clampNote(number(values.loNote) ?? 0), clampNote(number(values.hiNote) ?? 127)],
        vels: [clampNote(number(values.loVel) ?? 0), clampNote(number(values.hiVel) ?? 127)],
        shift: (number(values.tuning) ?? 0) * 100,
        gain: volumeOf(volume),
        loopFrames: looped ? [number(values.loopStart)!, number(values.loopEnd)!] : undefined,
      }))
    }
  }
  return { zones, release: release ? Math.max(MIN_RELEASE, release) : DEFAULT_RELEASE }
}
