import { create } from 'zustand'
import { advanceSequence, evaluateTiming, holdsChord, type DynamicsResult, type TimingResult } from '../core/coach'
import { countHit, echoPlay, mergeTimings, snapshotFields } from '../core/lesson'
import { inScale, pitchClass, SCALES } from '../core/theory'
import { audio, audioTime, cancelAudioGroup, onPerform, outputLatency, stop, type PerformEvent } from '../state/performer'
import { armedTrack, drumTrack, get, set, useStore, type State } from '../state/store'
import { lessonById, type LessonStep } from './lessons'

export type Phase = 'waiting' | 'countIn' | 'playing' | 'listening' | 'passed' | 'failed'

interface LessonState {
  stepIndex: number
  phase: Phase
  /** 0-1 progress within the current step. */
  progress: number
  /** Set when the last note was wrong, cleared by the next correct one. */
  slip: boolean
  result: TimingResult | null
  /** Strength of each hit in a soft-and-loud step, oldest first. */
  hits: number[]
  dynamics: DynamicsResult | null
  /** Audio-clock time at which the groove's first bar starts; drives the moving playhead. */
  grooveStart: number
  round: number
  finished: boolean
}

const fresh: LessonState = { stepIndex: 0, phase: 'waiting', progress: 0, slip: false, result: null, hits: [], dynamics: null, grooveStart: 0, round: 0, finished: false }
export const useLesson = create<LessonState>(() => fresh)
const lesson = useLesson.getState
const update = useLesson.setState

let position = 0
let velocities: number[] = []
let hits: { pad: number; time: number }[] = []
let phrase: number[] = []
/** The app state when the step began: a `state` step only passes on what the player does after that. */
let baseline: State | null = null
/** What the lesson's setups overwrote, put back when the lesson is left. */
let saved: Partial<State> | null = null
/** A lesson only counts as done when every step was actually passed. */
let skippedAny = false
let timers: ReturnType<typeof setTimeout>[] = []
const later = (fn: () => void, ms: number) => timers.push(setTimeout(fn, ms))
const cancelTimers = () => {
  timers.forEach(clearTimeout)
  timers = []
  cancelAudioGroup('lesson')
}

function currentStep(): LessonStep | undefined {
  const id = get().lessonId
  return id ? lessonById(id)?.steps[lesson().stepIndex] : undefined
}

function beginStep(stepIndex: number) {
  cancelTimers()
  position = 0
  velocities = []
  hits = []
  phrase = []
  update({ ...fresh, stepIndex })
  const step = currentStep()
  baseline = get()
  if (step?.setup) set(step.setup)
}

function restoreSetup() {
  if (saved) set(saved)
  saved = null
}

export function startLesson(id: string) {
  stop()
  restoreSetup()
  const setups = (lessonById(id)?.steps ?? []).flatMap((step) => (step.setup ? [step.setup] : []))
  saved = snapshotFields(get(), setups)
  set({ lessonId: id, view: 'learn' })
  skippedAny = false
  beginStep(0)
}

export function leaveLesson() {
  cancelTimers()
  restoreSetup()
  set({ lessonId: null })
}

function pass() {
  if (lesson().phase === 'passed') return
  update({ phase: 'passed', progress: 1, slip: false })
}

export function nextStep() {
  const id = get().lessonId
  const total = id ? (lessonById(id)?.steps.length ?? 0) : 0
  const next = lesson().stepIndex + 1
  if (next < total) return beginStep(next)
  if (id && !skippedAny) set((state) => ({ lessonsDone: { ...state.lessonsDone, [id]: true } }))
  update({ finished: true })
}

export const retryStep = () => beginStep(lesson().stepIndex)

export const prevStep = () => {
  if (lesson().stepIndex > 0) beginStep(lesson().stepIndex - 1)
}

/** Passes a step whose hardware mode the MPK never reports over MIDI, without penalizing lesson completion. */
export const confirmHardwareStep = () => pass()

/** Moves on without passing the step, so no exercise can ever block the rest of the lesson. */
export function skipStep() {
  skippedAny = true
  nextStep()
}

// ---------- groove: play pads against the click ----------

const COUNT_IN_BEATS = 4

/** Plays the target pattern so the player hears what is being asked. */
export function demoGroove() {
  const step = currentStep()
  if (step?.check.kind !== 'groove') return
  cancelAudioGroup('lesson')
  const { bpm, parts } = step.check
  const beat = 60 / bpm
  const start = audioTime() + 0.1
  const drums = drumTrack(get())
  for (let bar = 0; bar < 2; bar++) {
    for (let b = 0; b < 4; b++) audio().click(start + (bar * 4 + b) * beat, b === 0, 'lesson')
    for (const part of parts) {
      for (const at of part.beats) audio().drum(drums.id, drums.sound, part.pad, 0.9, start + (bar * 4 + at) * beat, 'lesson')
    }
  }
}

export function startGroove() {
  const step = currentStep()
  if (step?.check.kind !== 'groove') return
  cancelTimers()
  stop()
  const { bpm, bars } = step.check
  const beat = 60 / bpm
  const engine = audio()
  const origin = audioTime() + 0.15
  const first = origin + COUNT_IN_BEATS * beat
  for (let b = 0; b < COUNT_IN_BEATS + bars * 4; b++) engine.click(origin + b * beat, b % 4 === 0, 'lesson')
  hits = []
  update({ phase: 'countIn', result: null, grooveStart: first, progress: 0 })
  later(() => update({ phase: 'playing' }), (COUNT_IN_BEATS * beat + 0.15 - 0.2) * 1000)
  later(() => finishGroove(first, beat), ((COUNT_IN_BEATS + bars * 4) * beat + 0.45) * 1000)
}

function finishGroove(first: number, beat: number) {
  const step = currentStep()
  if (step?.check.kind !== 'groove') return
  const { bars, parts, bpm, pass: threshold } = step.check
  const merged = mergeTimings(
    parts.map((part) => {
      const targets = Array.from({ length: bars }, (_, bar) => part.beats.map((b) => bar * 4 + b)).flat()
      // The player follows the click they hear, which leaves the speakers later than scheduled.
      const played = hits.filter((hit) => hit.pad === part.pad).map((hit) => (hit.time - outputLatency() - first) / beat)
      return { result: evaluateTiming(played, targets, bpm), targets: targets.length }
    }),
  )
  update({ result: merged, phase: merged.score >= threshold ? 'passed' : 'failed', progress: merged.score / 100 })
}

// ---------- echo: hear a phrase, play it back ----------

export function startEcho() {
  const step = currentStep()
  if (step?.check.kind !== 'echo') return
  cancelTimers()
  const state = get()
  const root = 60 + state.key
  const steps = SCALES['Min P']
  phrase = [root]
  for (let i = 1; i < step.check.length; i++) phrase.push(root + steps[Math.floor(Math.random() * steps.length)])
  replayEcho()
}

export function replayEcho() {
  if (phrase.length === 0) return startEcho()
  cancelTimers()
  const state = get()
  const track = armedTrack(state)
  const gap = 0.55
  const start = audioTime() + 0.1
  phrase.forEach((note, i) => audio().playNote(track.id, track.sound, note, 0.8, start + i * gap, gap * 0.8, 'lesson'))
  position = 0
  update({ phase: 'listening', slip: false })
  later(() => update({ phase: 'playing' }), (phrase.length * gap + 0.1) * 1000)
}

// ---------- reacting to what the player does ----------

function onEvent(event: PerformEvent) {
  const step = currentStep()
  if (!step || get().view !== 'learn') return
  const state = lesson()
  if (state.phase === 'passed' || state.finished) return
  const check = step.check

  if (check.kind === 'sequence' && event.type === 'key') {
    const result = advanceSequence(position, event.note, check.notes)
    position = result.position
    update({ progress: position / check.notes.length, slip: !result.correct })
    if (position >= check.notes.length) pass()
  } else if (check.kind === 'chord' && (event.type === 'key' || event.type === 'keyUp')) {
    const wanted = check.notes.filter((note) => event.held.some((held) => pitchClass(held) === note)).length
    update({ progress: wanted / check.notes.length })
    if (holdsChord(event.held, check.notes)) pass()
  } else if (check.kind === 'count') {
    const matches =
      (check.source === 'keys' && event.type === 'key' && (!check.inScale || inScale(event.note, get().key, get().scale))) ||
      (check.source === 'pads' && event.type === 'pad' && (check.pad === undefined || check.pad === event.index))
    if (!matches || (event.type !== 'key' && event.type !== 'pad')) return
    const outcome = countHit(position, velocities, event.velocity, check.amount, check.velocitySpread)
    position = outcome.position
    velocities = outcome.velocities
    update({ progress: outcome.progress, slip: outcome.slip, hits: outcome.hits, dynamics: outcome.dynamics })
    if (outcome.passed) pass()
  } else if (check.kind === 'groove' && event.type === 'pad' && (state.phase === 'playing' || state.phase === 'countIn')) {
    hits.push({ pad: event.index, time: audioTime() })
  } else if (check.kind === 'echo' && event.type === 'key' && state.phase === 'playing') {
    // Between a finished phrase and the next one `phrase` is empty and keys do not count.
    const outcome = echoPlay({ round: state.round, position, phrase }, event.note, check.rounds)
    if (!outcome) return
    position = outcome.position
    update({ slip: !outcome.correct, progress: outcome.progress })
    if (outcome.done) {
      phrase = []
      update({ round: outcome.round })
      if (outcome.passed) pass()
      else later(startEcho, 900)
    }
  } else if (check.kind === 'signal' && event.type === 'signal' && event.name === check.name) {
    pass()
  }
}

onPerform(onEvent)

useStore.subscribe((state, previous) => {
  const step = currentStep()
  if (step?.check.kind === 'state' && baseline && state.view === 'learn' && lesson().phase === 'waiting' && step.check.check(state, baseline)) pass()
  // An exercise that runs on timers must not finish, and fail, while the player is elsewhere.
  if (previous.view === 'learn' && state.view !== 'learn' && ['countIn', 'playing', 'listening'].includes(lesson().phase)) {
    cancelTimers()
    position = 0
    velocities = []
    hits = []
    phrase = []
    update({ ...fresh, stepIndex: lesson().stepIndex })
  }
})
