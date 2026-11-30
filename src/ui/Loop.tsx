import { useEffect, useRef } from 'react'
import { INSTRUMENTS, KITS, instrumentById, kitById } from '../audio/sounds'
import { GRIDS, type GridId, type Track } from '../core/loop'
import { useT } from '../i18n/strings'
import {
  audio, audioTime, clearTrack, positionBeats, redo, refreshMix, selectSound, setBars, setBpm, tapTempo, togglePlay, toggleRecord, undo,
} from '../state/performer'
import { set, updateTrack, useStore } from '../state/store'

/** Play, record, tempo and loop length. The only timeline controls the app has. */
export function Transport() {
  const t = useT()
  const playing = useStore((s) => s.playing)
  const recording = useStore((s) => s.recording)
  const countingIn = useStore((s) => s.countingIn)
  const bpm = useStore((s) => s.bpm)
  const bars = useStore((s) => s.bars)
  const metronome = useStore((s) => s.metronome)
  const quantize = useStore((s) => s.quantize)
  const canUndo = useStore((s) => s.canUndo)
  const canRedo = useStore((s) => s.canRedo)
  const readout = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    let frame = 0
    const draw = () => {
      const beat = positionBeats()
      const wrapped = ((beat % (bars * 4)) + bars * 4) % (bars * 4)
      if (readout.current) {
        readout.current.textContent = !playing ? '1.1' : beat < 0 ? `-${Math.ceil(-beat)}` : `${Math.floor(wrapped / 4) + 1}.${Math.floor(wrapped % 4) + 1}`
      }
      frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [playing, bars])

  return (
    <div className="transport">
      <button type="button" className={`record${recording ? ' on' : ''}`} onClick={toggleRecord} aria-pressed={recording} title="R">
        <i />
        {recording ? (countingIn ? t('countIn') : t('stopRecording')) : t('record')}
      </button>
      <button type="button" className="play" onClick={togglePlay} title="Space">
        <i className={playing ? 'square' : 'triangle'} />
        {playing ? t('stop') : t('playLoop')}
      </button>
      <span className="position" ref={readout}>1.1</span>

      <div className="group">
        <button type="button" onClick={undo} disabled={!canUndo}>{t('undo')}</button>
        <button type="button" onClick={redo} disabled={!canRedo}>{t('redo')}</button>
      </div>

      <div className="group tempo">
        <input
          type="number" min={30} max={240} value={bpm} aria-label="BPM"
          onChange={(e) => e.target.value && setBpm(Number(e.target.value))}
        />
        <span>BPM</span>
        <button type="button" onClick={tapTempo}>{t('tap')}</button>
        <button type="button" className={metronome ? 'on' : ''} aria-pressed={metronome} onClick={() => set({ metronome: !metronome })}>
          {t('metronome')}
        </button>
      </div>

      <div className="group">
        <label>
          <select value={bars} onChange={(e) => setBars(Number(e.target.value))} aria-label={t('bars')}>
            {[1, 2, 4, 8].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
          {t('bars')}
        </label>
        <label title={t('quantizeHint')}>
          {t('quantize')}
          <select value={quantize} onChange={(e) => set({ quantize: e.target.value as GridId })}>
            {Object.keys(GRIDS).map((id) => <option key={id}>{id}</option>)}
          </select>
        </label>
      </div>
    </div>
  )
}

function audition(track: Track, sound: string) {
  const engine = audio()
  if (track.kind === 'drums') {
    const now = audioTime()
    ;[0, 2, 1, 2].forEach((pad, i) => engine.drum(track.id, sound, pad, 0.9, now + i * 0.18))
  } else {
    const now = audioTime()
    ;[60, 64, 67].forEach((note, i) => engine.playNote(track.id, sound, note, 0.8, now + i * 0.16, 0.5))
  }
}

function SoundPicker({ track }: { track: Track }) {
  const t = useT()
  const anchor = `--sound-${track.id}`
  const id = `picker-${track.id}`
  const current = track.kind === 'drums' ? kitById(track.sound).name : instrumentById(track.sound).name
  const choose = (sound: string) => {
    selectSound(track.id, sound)
    audition(track, sound)
  }
  const groups =
    track.kind === 'drums'
      ? [{ title: t('kits'), items: KITS.map((kit) => ({ id: kit.id, name: kit.name })) }]
      : (['keys', 'synth', 'bass', 'pad'] as const).map((category) => ({
          title: t(category),
          items: INSTRUMENTS.filter((instrument) => instrument.category === category),
        }))
  return (
    <>
      <button type="button" className="sound" popoverTarget={id} style={{ anchorName: anchor } as React.CSSProperties} title={t('chooseSound')}>
        {current}
      </button>
      <div id={id} popover="auto" className="picker" style={{ positionAnchor: anchor } as React.CSSProperties}>
        {groups.map((group) => (
          <div key={group.title}>
            <h4>{group.title}</h4>
            {group.items.map((item) => (
              <button key={item.id} type="button" className={item.id === track.sound ? 'current' : ''} onClick={() => choose(item.id)}>
                {item.name}
              </button>
            ))}
          </div>
        ))}
      </div>
    </>
  )
}

function Lane({ track, beats }: { track: Track; beats: number }) {
  const t = useT()
  if (track.notes.length === 0) return <div className="lane empty">{t(track.kind === 'drums' ? 'emptyDrums' : 'empty')}</div>
  const pitches = track.notes.map((note) => note.note)
  const low = track.kind === 'drums' ? 0 : Math.min(...pitches)
  const span = track.kind === 'drums' ? 15 : Math.max(11, Math.max(...pitches) - low)
  return (
    <div className="lane" style={{ '--beats': beats } as React.CSSProperties}>
      {track.notes.map((note, i) => (
        <i
          key={i}
          style={{
            left: `${(note.start / beats) * 100}%`,
            width: track.kind === 'drums' ? undefined : `${Math.max(0.6, (note.duration / beats) * 100)}%`,
            bottom: `${8 + ((note.note - low) / span) * 78}%`,
            opacity: 0.45 + note.velocity * 0.55,
          }}
        />
      ))}
    </div>
  )
}

/** The loop: one row for the pads and three layers for the keys, each with its own sound. */
export function Tracks() {
  const t = useT()
  const tracks = useStore((s) => s.tracks)
  const armed = useStore((s) => s.armed)
  const bars = useStore((s) => s.bars)
  const playing = useStore((s) => s.playing)
  const recording = useStore((s) => s.recording)
  const pro = useStore((s) => s.mode === 'pro')
  const playhead = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!playing) return
    let frame = 0
    const draw = () => {
      const length = bars * 4
      const beat = Math.max(0, positionBeats())
      if (playhead.current) playhead.current.style.left = `${((beat % length) / length) * 100}%`
      frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [playing, bars])

  let layer = 0
  return (
    <section className={`tracks${recording ? ' recording' : ''}`} aria-label="Loop">
      {tracks.map((track) => {
        const isDrums = track.kind === 'drums'
        const isArmed = isDrums || track.id === armed
        if (!isDrums) layer++
        return (
          <div key={track.id} className={`track ${track.kind}${isArmed ? ' armed' : ''}${track.muted ? ' muted' : ''}`}>
            <button
              type="button"
              className="arm"
              disabled={isDrums}
              aria-pressed={isArmed}
              title={isArmed ? t('armed') : t('arm')}
              onClick={() => set({ armed: track.id })}
            />
            <div className="who">
              <strong>{isDrums ? t('drums') : `${t('layer')} ${layer}`}</strong>
              <SoundPicker track={track} />
            </div>
            <Lane track={track} beats={bars * 4} />
            {pro && (
              <input
                type="range" min={0} max={1} step={0.01} value={track.volume} aria-label={t('volume')}
                onChange={(e) => { updateTrack(track.id, { volume: Number(e.target.value) }); refreshMix() }}
              />
            )}
            <button
              type="button" className={`small${track.muted ? ' on' : ''}`} aria-pressed={track.muted} title={t('mute')}
              onClick={() => { updateTrack(track.id, { muted: !track.muted }); refreshMix() }}
            >M</button>
            <button type="button" className="small" title={t('clear')} disabled={track.notes.length === 0} onClick={() => clearTrack(track.id)}>×</button>
          </div>
        )
      })}
      <div className="playhead-rail"><div ref={playhead} className={`playhead${playing ? ' on' : ''}`} /></div>
    </section>
  )
}
