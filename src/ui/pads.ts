import { useMemo } from 'react'
import { cssColor } from '../core/display'
import { padColors, padLabels, padPlayOf, stepBarOf, type PadContext } from '../state/padLook'
import { drumTrack, loopBeats, useStore } from '../state/store'

export function usePadContext(): PadContext {
  const play = useStore(padPlayOf)
  const key = useStore((s) => s.key)
  const scale = useStore((s) => s.scale)
  const kit = useStore((s) => drumTrack(s).sound)
  const samples = useStore((s) => s.sampleNames)
  const drumNotes = useStore((s) => drumTrack(s).notes)
  const stepPad = useStore((s) => s.stepPad)
  const stepBar = useStore(stepBarOf)
  const beats = useStore(loopBeats)
  const groove = useStore((s) => s.groove)
  const grooveTrack = useStore((s) => s.grooveTrack)
  const groovePage = useStore((s) => s.groovePage)
  // Kits from the sound folder name their pads only once main's scan arrives, after the first render.
  const userSounds = useStore((s) => s.userSounds)
  return useMemo(
    () => ({ play, key, scale, kit, samples, drumNotes, stepPad, stepBar, loopBeats: beats, groove, grooveTrack, groovePage }),
    [play, key, scale, kit, samples, drumNotes, stepPad, stepBar, beats, groove, grooveTrack, groovePage, userSounds],
  )
}

/** The CSS colour of each pad, the same colours the MPK pads light. */
export function usePadColors(): string[] {
  const context = usePadContext()
  return useMemo(() => padColors(context).map(cssColor), [context])
}

/** The label of each pad: its chord, its step's sound, or its drum sound or audio file. */
export function usePadNames(): string[] {
  const context = usePadContext()
  return useMemo(() => padLabels(context), [context])
}
