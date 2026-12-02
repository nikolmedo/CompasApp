import { useEffect, useRef } from 'react'
import { NOTE_NAMES, SOLFEGE } from '../core/theory'
import { useT } from '../i18n/strings'
import { lessonById, LESSONS, type StepCheck } from '../lessons/lessons'
import {
  confirmHardwareStep, demoGroove, leaveLesson, nextStep, prevStep, replayEcho, retryStep, skipStep, startEcho, startGroove, startLesson, useLesson,
} from '../lessons/runner'
import { audioTime } from '../state/performer'
import { useStore } from '../state/store'
import { usePadColors, usePadNames } from './pads'
import { Controller } from './Controller'
import { Tracks } from './Loop'

function LessonList() {
  const t = useT()
  const lang = useStore((s) => s.lang)
  const done = useStore((s) => s.lessonsDone)
  const next = LESSONS.find((lesson) => !done[lesson.id])
  return (
    <div className="lesson-list">
      <header>
        <h1>{t('lessonsTitle')}</h1>
        <p>{t('lessonsIntro')}</p>
      </header>
      <ol>
        {LESSONS.map((lesson, i) => (
          <li key={lesson.id} className={`${done[lesson.id] ? 'done' : ''}${lesson === next ? ' next' : ''}`}>
            <span className="number">{String(i + 1).padStart(2, '0')}</span>
            <div>
              <h2>{lesson.title[lang]}</h2>
              <p>{lesson.goal[lang]}</p>
            </div>
            <span className="mono">{lesson.minutes} {t('minutes')}</span>
            <button type="button" className={lesson === next ? 'primary' : ''} onClick={() => startLesson(lesson.id)}>
              {done[lesson.id] ? t('again') : t('start')}
            </button>
          </li>
        ))}
      </ol>
    </div>
  )
}

/** One bar of the target rhythm, with a playhead that follows the click. */
function GrooveGrid({ check }: { check: Extract<StepCheck, { kind: 'groove' }> }) {
  const start = useLesson((s) => s.grooveStart)
  const phase = useLesson((s) => s.phase)
  const head = useRef<HTMLDivElement>(null)
  const colors = usePadColors()
  const names = usePadNames()
  const running = phase === 'countIn' || phase === 'playing'

  useEffect(() => {
    if (!running) return
    let frame = 0
    const beat = 60 / check.bpm
    const draw = () => {
      const position = (audioTime() - start) / beat
      if (head.current) {
        head.current.style.opacity = position >= 0 ? '1' : '0'
        head.current.style.left = `${(((position % 4) + 4) % 4) * 25}%`
      }
      frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [running, start, check.bpm])

  return (
    <div className="groove">
      <div className="count">{[1, 2, 3, 4].map((n) => <span key={n}>{n}</span>)}</div>
      {check.parts.map((part) => (
        <div key={part.pad} className="groove-row" style={{ '--pad': colors[part.pad] } as React.CSSProperties}>
          <b>{names[part.pad]}</b>
          <div className="groove-lane">
            {part.beats.map((beat) => <i key={beat} style={{ left: `${beat * 25}%` }} />)}
          </div>
        </div>
      ))}
      <div className="groove-head-rail"><div ref={head} className="groove-head" /></div>
    </div>
  )
}

function Target({ check }: { check: StepCheck }) {
  const lang = useStore((s) => s.lang)
  const progress = useLesson((s) => s.progress)
  const names = lang === 'es' ? SOLFEGE : NOTE_NAMES
  if (check.kind !== 'sequence' && check.kind !== 'chord') return null
  const reached = Math.round(progress * check.notes.length)
  return (
    <div className="targets">
      {check.notes.map((note, i) => <span key={i} className={i < reached ? 'hit' : ''}>{names[note]}</span>)}
    </div>
  )
}

/** One bar per hit, as tall as it was hard, with the softest and hardest values in MIDI terms (1-127). */
function Dynamics({ required, amount }: { required: number; amount: number }) {
  const t = useT()
  const hits = useLesson((s) => s.hits)
  const dynamics = useLesson((s) => s.dynamics)
  const midi = (value: number) => Math.round(value * 127)
  // One slot per hit of the attempt, so it is visible how many are left before it is judged.
  return (
    <div className="dynamics">
      <div className="hit-bars" aria-hidden="true">
        {Array.from({ length: amount }, (_, i) => (
          <i key={i} className={i < hits.length ? '' : 'pending'} style={{ height: i < hits.length ? `${Math.max(6, hits[i] * 100)}%` : undefined }} />
        ))}
      </div>
      <p className="mono">
        {t('hitOf')} {hits.length}/{amount}
        {dynamics && <> · {t('softest')} {midi(dynamics.softest)} · {t('hardest')} {midi(dynamics.hardest)} · {t('rangeNeeded')} {midi(required)}</>}
      </p>
    </div>
  )
}

function LessonPlayer({ id }: { id: string }) {
  const t = useT()
  const lang = useStore((s) => s.lang)
  const connected = useStore((s) => s.inputs.length > 0)
  const state = useLesson()
  const lesson = lessonById(id)!
  const step = lesson.steps[state.stepIndex]
  const check = step.check
  const index = LESSONS.indexOf(lesson)
  const following = LESSONS[index + 1]

  if (state.finished) {
    return (
      <div className="lesson-done">
        <span className="number">{String(index + 1).padStart(2, '0')}</span>
        <h1>{t('lessonDone')}</h1>
        <p>{lesson.title[lang]}</p>
        <div className="actions">
          {following && <button type="button" className="primary" onClick={() => startLesson(following.id)}>{t('nextLesson')}: {following.title[lang]}</button>}
          <button type="button" onClick={leaveLesson}>{t('back')}</button>
        </div>
      </div>
    )
  }

  const passed = state.phase === 'passed'
  const reached = check.kind === 'sequence' ? Math.round(state.progress * check.notes.length) : 0
  const targetPitchClasses = passed
    ? []
    : check.kind === 'sequence'
      ? check.notes[reached] !== undefined ? [check.notes[reached]] : []
      : check.kind === 'chord'
        ? check.notes
        : []
  const targetPads = passed
    ? []
    : check.kind === 'groove'
      ? check.parts.map((part) => part.pad)
      : check.kind === 'count' && check.source === 'pads' && check.pad !== undefined
        ? [check.pad]
        : []

  const feedback = passed
    ? t('wellDone')
    : state.phase === 'failed'
      ? t('tryAgain')
      : state.phase === 'listening'
        ? t('listening')
        : check.kind === 'echo' && state.phase === 'playing'
          ? state.slip ? t('wrongNote') : t('yourTurn')
          : state.dynamics?.fullLevel
            ? t('fullLevelOn')
            : state.slip
              ? check.kind === 'count' ? t('needRange') : t('wrongNote')
              : ''

  return (
    <div className="lesson">
      <div className="lesson-card">
        <div className="lesson-nav">
          <button type="button" className="link" onClick={leaveLesson}>← {t('back')}</button>
          {state.stepIndex > 0 && <button type="button" className="link" onClick={prevStep}>{t('prevStep')}</button>}
        </div>
        <p className="eyebrow">{lesson.title[lang]} · {t('step')} {state.stepIndex + 1}/{lesson.steps.length}</p>
        <p className="instruction">{step.text[lang]}</p>
        {step.onDevice && <p className="on-device"><b>{t('onDevice')}</b> {step.onDevice[lang]}</p>}

        <Target check={check} />
        {check.kind === 'groove' && <GrooveGrid check={check} />}
        {check.kind === 'count' && check.velocitySpread !== undefined && <Dynamics required={check.velocitySpread} amount={check.amount} />}

        <div className="actions">
          {check.kind === 'groove' && !passed && (
            <>
              <button type="button" onClick={demoGroove}>{t('listen')}</button>
              <button type="button" className="primary" disabled={state.phase === 'countIn' || state.phase === 'playing'} onClick={startGroove}>{t('go')}</button>
            </>
          )}
          {check.kind === 'echo' && !passed && (
            <>
              <button type="button" className="primary" onClick={startEcho}>{t('playPhrase')}</button>
              <button type="button" onClick={replayEcho}>{t('replay')}</button>
            </>
          )}
          {connected && step.hardwareUnreported && !passed && (
            <button type="button" className="primary" onClick={confirmHardwareStep}>{t('doneOnDevice')}</button>
          )}
          {state.phase === 'failed' && <button type="button" onClick={retryStep}>{t('again')}</button>}
          {passed && (
            <button type="button" className="primary" onClick={nextStep} autoFocus>
              {state.stepIndex + 1 < lesson.steps.length ? t('next') : t('finish')}
            </button>
          )}
          {!passed && <button type="button" className="link skip" onClick={skipStep}>{t('skip')}</button>}
        </div>

        <div className={`meter${passed ? ' passed' : ''}`}><i style={{ width: `${state.progress * 100}%` }} /></div>
        <p className={`feedback${passed ? ' ok' : ''}`} role="status">{feedback}</p>
        {state.result && (
          <p className="result">
            <b className="mono">{state.result.score}</b> {t('score')} · {state.result.matched} {t('hitsOk')} · {state.result.missed} {t('hitsMissed')} · {state.result.extra} {t('hitsExtra')}
            <br />
            {t(state.result.tendency)} <span className="mono">({state.result.meanOffsetMs > 0 ? '+' : ''}{Math.round(state.result.meanOffsetMs)} ms)</span>
          </p>
        )}
      </div>
      {lesson.showTracks && <Tracks />}
      <Controller targetPitchClasses={targetPitchClasses} targetPads={targetPads} />
    </div>
  )
}

export function Learn() {
  const lessonId = useStore((s) => s.lessonId)
  return lessonId ? <LessonPlayer id={lessonId} /> : <LessonList />
}
