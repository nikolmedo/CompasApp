// Pad pressure (polyphonic aftertouch on the MPK pads) while a pad is held. Like Push's poly aftertouch, each pad has
// its own value; like the MPC and Push note repeat, pressure sets how hard repeats hit.

/**
 * How loud a held chord pad sounds at `pressure` (0-1): resting the finger on the pad (around 0.5, which the MPK
 * reports right after a hit) keeps the level of the hit, pressing harder swells it to half again as loud, and easing
 * off fades it to half.
 */
export function pressureGain(pressure: number): number {
  return 0.5 + Math.min(1, Math.max(0, pressure))
}

/** The velocity of a note repeat on a held pad: its pressure once the pad reports one, else the velocity of the hit. */
export function repeatVelocity(pressure: number | undefined, velocity: number): number {
  return pressure !== undefined && pressure > 0 ? Math.min(1, pressure) : velocity
}
