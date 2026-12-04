/** One recording in a sample bank. */
export interface SampleZone {
  /** Path under the app's `samples/` folder. */
  file: string
  /** MIDI note the recording sounds at. */
  root: number
  /** Velocity layer, 0 the softest. */
  layer: number
  /** How far the recording is from `root`, in cents, measured when the bank was built. */
  tune?: number
  /** Sustain loop, start and end in seconds, for notes held longer than the recording. */
  loop?: [number, number]
  /** Sustain loop in frames of the recording, as the player's own instruments give it. */
  loopFrames?: [number, number]
  /** Lowest and highest MIDI note this recording plays; zones without it go by nearest root. */
  keys?: [number, number]
  /** Lowest and highest velocity (0-127) this recording plays. */
  vels?: [number, number]
  /** Level of this recording against the others of the bank, linear. */
  gain?: number
}

/** A set of recordings that together play one instrument or one drum hit. */
export interface SampleBank {
  /** Library the recordings come from (see CREDITS.md). */
  source: 'VCSL' | 'VSCO' | 'user'
  layers: number
  zones: SampleZone[]
}

/** Velocity 0-1 split evenly over the layers. */
export const layerFor = (velocity: number, layers: number) => Math.max(0, Math.min(layers - 1, Math.floor(velocity * layers)))

/**
 * The recording to play for a note, and the playback rate that brings it to pitch. `round`
 * cycles through recordings of the same note and layer (round robins), so repeated hits differ.
 */
export function pickZone(bank: SampleBank, note: number, velocity: number, round = 0): { zone: SampleZone; rate: number } | undefined {
  if (!bank.zones.length) return undefined
  // The player's own instruments say which keys and velocities each recording plays: honour that when a zone holds the note.
  const midiVelocity = Math.round(velocity * 127)
  const inRange = bank.zones.filter(
    (zone) => zone.keys && note >= zone.keys[0] && note <= zone.keys[1] && (!zone.vels || (midiVelocity >= zone.vels[0] && midiVelocity <= zone.vels[1])),
  )
  if (inRange.length) {
    const zone = inRange[round % inRange.length]
    return { zone, rate: 2 ** ((note - zone.root) / 12 - (zone.tune ?? 0) / 1200) }
  }
  const wanted = layerFor(velocity, bank.layers)
  // The nearest layer that has recordings: some libraries skip a layer on some notes.
  const layer = bank.zones.reduce((best, zone) => (Math.abs(zone.layer - wanted) < Math.abs(best - wanted) ? zone.layer : best), bank.zones[0].layer)
  const zones = bank.zones.filter((zone) => zone.layer === layer)
  // Nearest root; on a tie the higher one, since bending a recording down sounds more natural.
  const distance = (zone: SampleZone) => Math.abs(zone.root - note) - (zone.root > note ? 0.5 : 0)
  const best = Math.min(...zones.map(distance))
  const candidates = zones.filter((zone) => distance(zone) === best)
  const zone = candidates[round % candidates.length]
  return { zone, rate: 2 ** ((note - zone.root) / 12 - (zone.tune ?? 0) / 1200) }
}

export const bankFiles = (bank: SampleBank) => [...new Set(bank.zones.map((zone) => zone.file))]
