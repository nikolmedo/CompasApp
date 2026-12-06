/**
 * Step options of the Groove sequencer: probability, ratchet and accent. Pure, and deterministic: a step's roll
 * depends only on the song's seed and where it plays, so the live scheduler, which asks for a few sixteenths at a
 * time, and the WAV export, which asks for the whole song at once, hear the same passes.
 */

export const MAX_RATCHET = 4
/** Accent's velocity boost: 25 of MIDI's 127. */
export const ACCENT_BOOST = 25 / 127
/** The seed a song saved before seeds existed gets: any fixed value keeps its rolls the same on every load. */
export const DEFAULT_SEED = 1

/** FNV-1a over the keys' text: a small, stable 32-bit hash. */
function hash(keys: (number | string)[]): number {
  let h = 0x811c9dc5
  for (const char of keys.join('|')) {
    h ^= char.charCodeAt(0)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/** One draw of mulberry32 from a seed, in [0, 1). */
function draw(seed: number): number {
  let t = (seed + 0x6d2b79f5) >>> 0
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

/**
 * Whether a step plays this time. The absolute sixteenth fixes the pass and the step inside the part, so every pass
 * rolls again and the same song always rolls the same way. A track's id, not its index, keeps the rolls when other
 * tracks are added or removed.
 */
export function stepPlays(probability: number | undefined, seed: number, part: number, absolute: number, track: string): boolean {
  if (probability === undefined || probability >= 100) return true
  if (probability <= 0) return false
  return draw(hash([seed, part, absolute, track])) * 100 < probability
}

/** Accent's velocity, kept within the 0..1 a step stores. */
export const accented = (velocity: number, accent: boolean | undefined) => (accent ? Math.min(1, velocity + ACCENT_BOOST) : velocity)

/** The hits of a step that lasts `length` sixteenths from `start`: `ratchet` equal ones, back to back. */
export function ratchetHits(start: number, length: number, ratchet: number | undefined): { at: number; length: number }[] {
  const count = Math.max(1, Math.min(MAX_RATCHET, Math.round(ratchet ?? 1)))
  return Array.from({ length: count }, (_, i) => ({ at: start + (i * length) / count, length: length / count }))
}

/** A step that may play differently from pass to pass (ratchet or probability) never ties to its neighbours. */
export const neverTies = (step: { probability?: number; ratchet?: number }) => (step.ratchet ?? 1) > 1 || (step.probability ?? 100) < 100

/** A stream of numbers in [0, 1) from a seed: the same seed gives the same stream (used to generate and mutate a track). */
export function seededRandom(seed: number): () => number {
  let n = 0
  return () => draw((seed >>> 0) + Math.imul(n++, 0x9e3779b1))
}
