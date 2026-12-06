import { padColorsOf, padNameOf } from '../audio/sounds'
import { CHORD_ROLE_COLORS, GROOVE_SYNTH_COLORS, PAD_LIGHT_OFF } from '../core/display'
import { PAGE_STEPS, stepsOf as grooveSteps, trackLength, type Groove } from '../core/groove'
import { drumSteps, type LoopNote } from '../core/loop'
import { chordPad, noteLabel, type ScaleId } from '../core/theory'
import { drumTrack, loopBeats, type PadPlay, type State } from './store'

/** What the pads do: the Play view's choice, or the Groove view's steps. */
export type PadUse = PadPlay | 'groove'

/** Everything that decides what the 16 pads do, and so how they look. */
export interface PadContext {
  play: PadUse
  key: number
  scale: ScaleId
  kit: string
  samples: Record<number, string>
  drumNotes: LoopNote[]
  stepPad: number
  stepBar: number
  loopBeats: number
  groove: Groove
  grooveTrack: number
  groovePage: number
}

const PADS = Array.from({ length: 16 }, (_, pad) => pad)

/** Lessons always get drum pads: their pad steps ask for drum hits. */
export const padPlayOf = (state: State): PadUse => (state.view === 'learn' ? 'drums' : state.view === 'groove' ? 'groove' : state.padPlay)

/** The bar step edit shows, kept inside the loop when the loop gets shorter. */
export const stepBarOf = (state: State) => Math.max(0, Math.min(state.stepBar, loopBeats(state) / 4 - 1))

export const padContext = (state: State): PadContext => ({
  play: padPlayOf(state),
  key: state.key,
  scale: state.scale,
  kit: drumTrack(state).sound,
  samples: state.sampleNames,
  drumNotes: drumTrack(state).notes,
  stepPad: state.stepPad,
  stepBar: stepBarOf(state),
  loopBeats: loopBeats(state),
  groove: state.groove,
  grooveTrack: state.grooveTrack,
  groovePage: state.groovePage,
})

/** The colour a Groove track shows: its drum sound's kind, or the synth track's own colour. */
export function grooveTrackColor(groove: Groove, index: number): number {
  const track = groove.tracks[index]
  if (!track) return PAD_LIGHT_OFF
  if (track.kind === 'drums') return padColorsOf(groove.kit, {})[track.pad]
  return GROOVE_SYNTH_COLORS[groove.tracks.filter((t) => t.kind === 'synth').indexOf(track) % GROOVE_SYNTH_COLORS.length]
}

/** The picked track's steps on the shown page; a step past the track's own length is silent, so it shows dark. */
const grooveCells = (context: PadContext) =>
  PADS.map((pad) => {
    const step = context.groovePage * PAGE_STEPS + pad
    return step < trackLength(context.groove, context.grooveTrack) ? grooveSteps(context.groove, context.grooveTrack)[step] ?? null : null
  })

const stepsOf = (context: PadContext) => drumSteps(context.drumNotes, context.stepPad, context.stepBar, context.loopBeats)

/** The colour of each pad: the chord's role, the edited sound on filled steps, or the kind of drum sound. */
export function padColors(context: PadContext): number[] {
  if (context.play === 'chords') return PADS.map((pad) => CHORD_ROLE_COLORS[chordPad(pad, context.key, context.scale).role])
  if (context.play === 'groove') {
    const color = grooveTrackColor(context.groove, context.grooveTrack)
    return grooveCells(context).map((cell) => (cell ? color : PAD_LIGHT_OFF))
  }
  const drums = padColorsOf(context.kit, context.samples)
  if (context.play === 'steps') return stepsOf(context).map((on) => (on ? drums[context.stepPad] : PAD_LIGHT_OFF))
  return drums
}

/** The label of each pad: its chord and numeral, the edited sound on filled steps, or its drum sound or audio file. */
export function padLabels(context: PadContext): string[] {
  if (context.play === 'chords') {
    return PADS.map((pad) => {
      const chord = chordPad(pad, context.key, context.scale)
      return [chord.name, chord.numeral].filter(Boolean).join(' · ')
    })
  }
  if (context.play === 'groove') {
    const track = context.groove.tracks[context.grooveTrack]
    const drumName = track?.kind === 'drums' ? padNameOf(context.groove.kit, track.pad, {}) : ''
    return grooveCells(context).map((cell) => (!cell ? '' : track?.kind === 'drums' ? drumName : cell.notes.map(noteLabel).join(' ')))
  }
  const name = padNameOf(context.kit, context.stepPad, context.samples)
  if (context.play === 'steps') return stepsOf(context).map((on) => (on ? name : ''))
  return PADS.map((pad) => padNameOf(context.kit, pad, context.samples))
}

export const sameContext = (a: PadContext, b: PadContext) =>
  (Object.keys(a) as (keyof PadContext)[]).every((field) => a[field] === b[field])
