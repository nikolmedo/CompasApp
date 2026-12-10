import { padPlayOf } from '../state/padLook'
import { useStore } from '../state/store'

/**
 * True when the MPK is connected and plays its own Scale, Chord and Arp: the app's versions of those settings then
 * only shape on-screen playing, so they are shown disabled. Turning on processMidi makes them apply to the MPK too, and so
 * does key map follow, which the MPK cannot do itself.
 */
export const useDeviceOwnsKeys = () => useStore((s) => s.inputs.length > 0 && !s.processMidi && s.keyMap !== 'follow')

/** Key and scale also pick the chords the pads play, on screen and on the MPK, so chord pads keep them live. */
export const useDeviceOwnsKey = () => useStore((s) => s.inputs.length > 0 && !s.processMidi && s.keyMap !== 'follow' && padPlayOf(s) !== 'chords')
