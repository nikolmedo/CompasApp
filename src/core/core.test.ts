import { describe, expect, it } from 'vitest'
import { CATEGORIES, INSTRUMENTS, kitById, KITS, recommendedKnobs, PAD_NAMES, padColorsOf, padKinds, padNameOf, padNames } from '../audio/sounds'
import { buildPreset, parseChord, PRESET_BARS, PRESETS, voice } from './presets'
import { chordFor, chordName, chordPad, romanNumeral, snapToScale, SCALE_IDS, SCALES } from './theory'
import { ARP_MODES, arpCycle, Arpeggiator, DEFAULT_ARP, defaultSteps, divisionBeats, stepStart } from './arp'
import { bindingFrom, clockBpm, DEFAULT_MAPPING, DEVICE_PARAM, inferOctave, identityVersion, IDENTITY_REQUEST, isOpenMpk4, isScreenPort, learnStep, octaveFromReport, parseAkaiSysex, parseIdentityReply, readDeviceReport, parseMidi, portRole, relativeDelta, resolve, type LearnTarget, type Mapping } from './mapping'
import { assistTake, catchUp, drumSteps, firstTakeBars, magneticBeat, MAX_BARS, notesInRange, notesInWindow, placeNote, steadyTiming, quantizeBeat, duplicateNotes, removeNotes, resizeNotes, shiftNotes, snapDelta, stretchNotes, tidyNotes, toggleDrumStep, toMidiFile, validateSong, type LoopNote, type Track } from './loop'
import { akaiSysex, BUTTON_LED, buttonLedMessage, colorBytes, displayRows, cssColor, PAD_KIND_COLORS, PAD_LIGHT_HIT, padColorMessage, rowMessages, SCREEN_OWNER, screenOwnerMessage, screenStatusReply, screenText, transportLeds } from './display'
import { checkRelease, compareVersions, DOWNLOAD_STALL_MS, installerFor, needsCheck, nextUpdateState, releaseThenInstall, RELEASES_PAGE, type UpdateState } from './update'
import {
  addPart, addSlot, clearStep, clearTrack, GROOVE_STEPS, grooveEvents, MAX_PARTS, MAX_REPEATS, moveSlot, newGroove, pageSteps, partLength, patchTrack, positionAt,
  removePart, removeSlot, renamePart, selectPart, setPartLength, setRepeats, setStepNotes, slotStart, songSteps, stepsOf, heldNotes, toggleHit, toggleSplit, validateGroove,
  mapTrackKnobs, partChanges, partKnobs, setPartKnobs, syncKnobs,
} from './groove'
import { addToAttempt, advanceSequence, evaluateDynamics, evaluateTiming, holdsChord, suggest, type CoachContext } from './coach'

describe('identity', () => {
  // Synthetic: built from the layout in odd/plans/open-mpk4-source-notes.md, not captured from a device.
  const serial = Array.from({ length: 16 }, () => 0)
  const reply = [0xf0, 0x7e, 0x7f, 0x06, 0x02, 0x47, 0x5d, 0x00, 0x19, 0x00, 0x28, 0x04, 0x00, 0x07, 0x00, 0x00, 0x00, 0x00, ...serial, 0xf7]

  it('asks every device with the universal request', () => {
    expect(IDENTITY_REQUEST).toEqual([0xf0, 0x7e, 0x7f, 0x06, 0x01, 0xf7])
  })

  it('reads manufacturer, family, model and version and ignores the serial', () => {
    const identity = parseIdentityReply(reply)
    expect(identity).toEqual({ manufacturer: 0x47, family: 0x5d, model: 0x19, version: [0x28, 0x04, 0x00, 0x07] })
    expect(identityVersion(identity!)).toBe('40.4.0.7')
    expect(parseIdentityReply([...reply.slice(0, 18), ...Array.from({ length: 16 }, (_, i) => i + 1), 0xf7])).toEqual(identity)
  })

  it('returns null for anything that is not a whole identity reply', () => {
    expect(parseIdentityReply(IDENTITY_REQUEST)).toBeNull()
    expect(parseIdentityReply(reply.slice(0, 13))).toBeNull()
    expect(parseIdentityReply(reply.slice(0, -1))).toBeNull()
    expect(parseIdentityReply([...reply.slice(0, 4), 0x01, ...reply.slice(5)])).toBeNull()
    expect(parseIdentityReply([0xf0, 0x47, 0x00, 0x5d, 0x19, 0x00, 0x00, 0xf7])).toBeNull()
    expect(parseIdentityReply([...reply.slice(0, 10), 0x90, ...reply.slice(11)])).toBeNull()
    expect(parseIdentityReply([])).toBeNull()
    expect(parseIdentityReply(reply.slice(0, 14))).toBeNull()
    expect(parseIdentityReply([...reply.slice(0, 10), 0x80, ...reply.slice(11)])).toBeNull()
    expect(parseIdentityReply(reply.slice(0, -1))).toBeNull()
    expect(() => parseIdentityReply(new Array(3000).fill(0x41))).not.toThrow()
    expect(parseIdentityReply(new Array(3000).fill(0x41))).toBeNull()
  })
})

describe('theory', () => {
  it('has the 19 scales of the MPK mini IV and 12 more, each starting on its root', () => {
    expect(SCALE_IDS).toHaveLength(31)
    for (const id of SCALE_IDS) expect(SCALES[id][0]).toBe(0)
  })

  it('snaps out-of-scale notes to the closest scale tone, or ignores them', () => {
    expect(snapToScale(61, 0, 'Maj')).toBe(62)
    expect(snapToScale(60, 0, 'Maj')).toBe(60)
    expect(snapToScale(61, 0, 'Maj', 'Igno')).toBeNull()
    expect(snapToScale(70, 9, 'Min P')).toBe(69)
  })

  it('builds diatonic chords from one key', () => {
    const c = { type: '1-3-5', key: 0, scale: 'Maj', inversion: 0 } as const
    expect(chordFor(60, c)).toEqual([60, 64, 67])
    expect(chordName(chordFor(62, c))).toBe('Dm')
    expect(chordName(chordFor(71, c))).toBe('Bdim')
    expect(chordFor(67, { ...c, type: '+7' })).toEqual([67, 71, 74, 77])
    expect(chordFor(60, { ...c, type: '+7+9' })).toEqual([60, 64, 67, 71, 74])
    expect(romanNumeral(chordFor(69, c), 0, 'Maj')).toBe('vi')
  })

  it('keeps fixed chord shapes regardless of scale and applies inversions', () => {
    const base = { key: 0, scale: 'Maj', inversion: 0 } as const
    expect(chordFor(62, { ...base, type: 'Dom7' })).toEqual([62, 66, 69, 72])
    expect(chordFor(60, { ...base, type: '1-3-5', inversion: 1 })).toEqual([64, 67, 72])
    expect(chordFor(60, { ...base, type: 'Maj7', inversion: 3 })).toEqual([71, 72, 76, 79])
  })
})

describe('chord pads', () => {
  it('plays the triads of the key on bank A, the tonic again an octave up on pad 8', () => {
    const pads = Array.from({ length: 8 }, (_, pad) => chordPad(pad, 0, 'Maj'))
    expect(pads.map((pad) => pad.name)).toEqual(['C', 'Dm', 'Em', 'F', 'G', 'Am', 'Bdim', 'C'])
    expect(pads.map((pad) => pad.numeral)).toEqual(['I', 'ii', 'iii', 'IV', 'V', 'vi', 'vii°', 'I'])
    expect(pads[0].notes).toEqual([48, 52, 55])
    expect(pads[7].notes).toEqual([60, 64, 67])
  })

  it('plays the same chords with a seventh on bank B', () => {
    expect(chordPad(8, 0, 'Maj')).toMatchObject({ name: 'Cmaj7', notes: [48, 52, 55, 59] })
    expect(chordPad(12, 0, 'Maj')).toMatchObject({ name: 'G7', numeral: 'V' })
  })

  it('follows the key and scale', () => {
    expect(chordPad(0, 9, 'Aeol')).toMatchObject({ name: 'Am', notes: [57, 60, 64] })
    expect(chordPad(4, 9, 'Aeol').name).toBe('Em')
  })

  it('marks each chord as home, away or tension by its root', () => {
    const functions = (scale: 'Maj' | 'Aeol') => Array.from({ length: 8 }, (_, pad) => chordPad(pad, 0, scale).role)
    expect(functions('Maj')).toEqual(['tonic', 'subdominant', 'tonic', 'subdominant', 'dominant', 'tonic', 'dominant', 'tonic'])
    expect(functions('Aeol')).toEqual(['tonic', 'subdominant', 'tonic', 'subdominant', 'dominant', 'tonic', 'dominant', 'tonic'])
  })

  it('still gives eight playable chords in scales without seven notes', () => {
    for (const scale of SCALE_IDS) {
      for (let pad = 0; pad < 16; pad++) {
        const chord = chordPad(pad, 2, scale)
        expect(chord.notes.length).toBeGreaterThanOrEqual(3)
        expect(chord.notes.every((note) => note >= 0 && note <= 127)).toBe(true)
      }
    }
  })
})

describe('arpeggiator', () => {
  it('orders a cycle per mode', () => {
    const held = [64, 60, 67]
    expect(arpCycle(held, 'Up', 1)).toEqual([60, 64, 67])
    expect(arpCycle(held, 'Dwn', 1)).toEqual([67, 64, 60])
    expect(arpCycle(held, 'Exc', 1)).toEqual([60, 64, 67, 64])
    expect(arpCycle(held, 'Inc', 1)).toEqual([60, 64, 67, 67, 64, 60])
    expect(arpCycle(held, 'Ord', 1)).toEqual([64, 60, 67])
    expect(arpCycle(held, 'Up', 2)).toEqual([60, 64, 67, 72, 76, 79])
  })

  it('keeps the first seven modes in the same order and output as before', () => {
    expect(ARP_MODES.slice(0, 7)).toEqual(['Up', 'Dwn', 'Exc', 'Inc', 'Ord', 'Rnd', 'Chor'])
    expect(arpCycle([64, 60, 67], 'Exc', 2)).toEqual([60, 64, 67, 72, 76, 79, 76, 72, 67, 64])
    expect(arpCycle([64, 60, 67], 'Rnd', 1)).toEqual([60, 64, 67])
  })

  it('orders the extra modes for held C E G, one octave', () => {
    const held = [64, 60, 67]
    expect(arpCycle(held, 'DnU', 1)).toEqual([67, 64, 60, 64])
    expect(arpCycle(held, 'Cnv', 1)).toEqual([60, 67, 64])
    expect(arpCycle(held, 'Pnk', 1)).toEqual([60, 67, 64, 67])
    expect(arpCycle(held, 'Thm', 1)).toEqual([60, 64, 60, 67])
    expect(arpCycle(held, 'Bnc', 1)).toEqual([60, 64, 64, 67, 67])
  })

  it('builds the extra modes over the notes of every octave', () => {
    const held = [60, 64, 67]
    expect(arpCycle(held, 'DnU', 2)).toEqual([79, 76, 72, 67, 64, 60, 64, 67, 72, 76])
    expect(arpCycle(held, 'Cnv', 2)).toEqual([60, 79, 64, 76, 67, 72])
    expect(arpCycle(held, 'Pnk', 2)).toEqual([60, 79, 64, 79, 67, 79, 72, 79, 76, 79])
    expect(arpCycle(held, 'Thm', 2)).toEqual([60, 64, 60, 67, 60, 72, 60, 76, 60, 79])
    expect(arpCycle(held, 'Bnc', 2)).toEqual([60, 64, 64, 67, 67, 72, 72, 76, 76, 79, 79])
  })

  it('handles one and two held notes in the extra modes', () => {
    for (const mode of ['DnU', 'Cnv', 'Pnk', 'Thm', 'Bnc'] as const) expect(arpCycle([60], mode, 1)).toEqual([60])
    expect(arpCycle([60, 64], 'DnU', 1)).toEqual([64, 60])
    expect(arpCycle([60, 64], 'Cnv', 1)).toEqual([60, 64])
    expect(arpCycle([60, 64], 'Pnk', 1)).toEqual([60, 64])
    expect(arpCycle([60, 64], 'Thm', 1)).toEqual([60, 64])
    expect(arpCycle([60, 64], 'Bnc', 1)).toEqual([60, 64, 64])
  })

  it('walks the scale from the lowest to the highest held note, and plays Up without a scale', () => {
    const cMajor = { key: 0, scale: 'Maj' as const }
    expect(arpCycle([67, 60, 64], 'Wlk', 1, cMajor)).toEqual([60, 62, 64, 65, 67])
    expect(arpCycle([60, 64, 67], 'Wlk', 2, cMajor)).toEqual([60, 62, 64, 65, 67, 72, 74, 76, 77, 79])
    expect(arpCycle([60, 64, 67], 'Wlk', 1)).toEqual([60, 64, 67])
    // One held note climbs `octaves` octaves of the scale.
    expect(arpCycle([60], 'Wlk', 1, cMajor)).toEqual([60, 62, 64, 65, 67, 69, 71, 72])
    expect(arpCycle([60], 'Wlk', 1)).toEqual([60])
  })

  it('the Arpeggiator hands the scale to ScaleWalk', () => {
    const arp = new Arpeggiator(() => 0.99)
    const walk = { ...DEFAULT_ARP, mode: 'Wlk' as const }
    expect([0, 1, 2].map((i) => arp.next([60, 67], walk, i, { key: 0, scale: 'Maj' })?.notes[0])).toEqual([60, 62, 64])
  })

  it('computes step lengths and swing', () => {
    expect(divisionBeats('1/4')).toBe(1)
    expect(divisionBeats('1/16')).toBe(0.25)
    expect(divisionBeats('1/8T')).toBeCloseTo(1 / 3)
    expect(stepStart(1, 0.5, 50)).toBe(0.5)
    expect(stepStart(1, 0.5, 75)).toBe(0.75)
    expect(stepStart(2, 0.5, 75)).toBe(1)
  })

  it('walks the cycle, plays chords in Chor mode and applies pattern steps', () => {
    const arp = new Arpeggiator(() => 0.99)
    const held = [60, 64, 67]
    expect([0, 1, 2, 3].map((i) => arp.next(held, DEFAULT_ARP, i)?.notes[0])).toEqual([60, 64, 67, 60])
    expect(arp.next(held, { ...DEFAULT_ARP, mode: 'Chor' }, 0)?.notes).toEqual(held)

    const steps = defaultSteps()
    steps[1] = { state: 'off', sustain: false, ratchet: false }
    steps[2] = { state: 'accent', sustain: true, ratchet: true }
    const skip = { ...DEFAULT_ARP, pattern: true, steps }
    arp.reset()
    expect(arp.next(held, skip, 0)?.notes).toEqual([60])
    expect(arp.next(held, skip, 1)).toBeNull()
    const accented = arp.next(held, skip, 2)!
    expect(accented.notes).toEqual([67])
    expect(accented.velocityScale).toBeGreaterThan(1)
    expect(accented.gate).toBe(1.1)
    expect(accented.ratchet).toBe(true)

    arp.reset()
    const rest = { ...skip, patternStyle: 'Rest' as const }
    arp.next(held, rest, 0)
    arp.next(held, rest, 1)
    expect(arp.next(held, rest, 2)?.notes).toEqual([64])
  })

  it('mutate lifts a step one octave and keeps notes within MIDI 0-127', () => {
    const arp = new Arpeggiator(() => 0)
    const event = arp.next([60], { ...DEFAULT_ARP, mutate: true, mutatePercent: 50, randomPercent: 1 }, 0)
    expect(event?.notes).toEqual([72])
    expect(arpCycle([120], 'Up', 3).every((n) => n >= 0 && n <= 127)).toBe(true)
    const high = arp.next([124], { ...DEFAULT_ARP, mutate: true, mutatePercent: 100, randomPercent: 1 }, 0)
    expect(high?.notes[0]).toBeLessThanOrEqual(127)
    expect(high?.notes[0]! % 12).toBe(124 % 12)
  })
})

describe('midi mapping', () => {
  it('parses channel and realtime messages', () => {
    expect(parseMidi([0x99, 36, 100])).toEqual({ type: 'noteon', channel: 10, note: 36, velocity: 100 })
    expect(parseMidi([0x90, 60, 0])).toMatchObject({ type: 'noteoff', channel: 1 })
    expect(parseMidi([0xe0, 0, 64])).toEqual({ type: 'pitchbend', channel: 1, value: 0 })
    expect(parseMidi([0xd9, 80])).toEqual({ type: 'pressure', channel: 10, note: null, value: 80 })
    expect(parseMidi([0xf8])).toEqual({ type: 'clock' })
    expect(parseMidi([0xf0, 1, 2])).toBeNull()
  })

  it('tells performance, control and DIN ports apart on both systems', () => {
    expect(portRole('MPK mini IV')).toBe('performance')
    expect(portRole('MPK Mini IV MIDI Port')).toBe('performance')
    expect(portRole('MIDIIN2 (MPK mini IV)')).toBe('control')
    expect(portRole('MPK Mini IV Software Control Port')).toBe('control')
    expect(portRole('MPK Mini IV Din Port')).toBe('din')
    expect(portRole('OPEN MPK4')).toBe('performance')
    expect(portRole('MIDI Port (OPEN MPK4)')).toBe('performance')
  })

  it('recognises OPEN MPK4 by its port name and never gives it the MPK screen', () => {
    expect(isOpenMpk4('OPEN MPK4')).toBe(true)
    expect(isOpenMpk4('MIDI Port (OPEN MPK4)')).toBe(true)
    expect(isOpenMpk4('open mpk4 MIDI Port')).toBe(true)
    for (const name of ['MPK mini IV', 'MIDIOUT2 (MPK mini IV)', 'MPK Mini IV DAW Port', 'MPK mini 3', '']) expect(isOpenMpk4(name)).toBe(false)
    expect(isScreenPort('OPEN MPK4')).toBe(false)
    expect(isScreenPort('MIDIOUT2 (MPK mini IV)')).toBe(true)
    expect(isScreenPort('MPK mini IV DAW Port')).toBe(true)
    expect(isScreenPort('MIDI Port (OPEN MPK4)')).toBe(false)
    expect(isScreenPort('MIDIOUT5 (MPK mini IV)')).toBe(false)
    expect(portRole('MIDIOUT2 (MPK mini IV)')).toBe('control')
    expect(portRole('MPK mini IV DAW Port')).toBe('control')
    expect(portRole('MIDIOUT5 (MPK mini IV)')).toBe('din')
  })

  it('routes notes to pads or keys and decodes knobs', () => {
    const m = DEFAULT_MAPPING
    expect(resolve(parseMidi([0x99, 44, 90])!, 'performance', m)).toEqual({ target: 'pad', index: 8, on: true, velocity: 90 })
    expect(resolve(parseMidi([0x90, 44, 90])!, 'performance', m)).toMatchObject({ target: 'key', note: 44 })
    expect(resolve(parseMidi([0x90, 44, 90])!, 'control', m)).toBeNull()
    expect(resolve(parseMidi([0xb0, 25, 3])!, 'control', m)).toEqual({ target: 'knob', index: 1, value: 3, relative: true })
    expect(resolve(parseMidi([0xb0, 25, 127])!, 'control', m)).toMatchObject({ value: -1 })
    expect(resolve(parseMidi([0xb0, 25, 64])!, 'control', m)).toMatchObject({ value: -64 })
    expect(resolve(parseMidi([0xb0, 25, 100])!, 'control', { ...m, knobMode: 'Abs' })).toMatchObject({ value: 100, relative: false })
    expect(relativeDelta(3)).toBe(3)
    expect(resolve(parseMidi([0xb0, 64, 127])!, 'performance', m)).toEqual({ target: 'sustain', on: true })
    expect(resolve(parseMidi([0xb0, 1, 50])!, 'performance', m)).toEqual({ target: 'mod', value: 50 })
  })

  it('ignores knob copies on the DIN port, where a relative turn would count twice', () => {
    const m = DEFAULT_MAPPING
    expect(resolve(parseMidi([0xb0, 25, 3])!, 'din', m)).toBeNull()
    expect(resolve(parseMidi([0xb0, 25, 3])!, 'performance', m)).toMatchObject({ target: 'knob', index: 1 })
  })

  it('takes pad pressure and program changes only from the pad channel', () => {
    const m = DEFAULT_MAPPING
    expect(resolve(parseMidi([0xa9, 36, 80])!, 'performance', m)).toEqual({ target: 'padPressure', index: 0, value: 80 })
    expect(resolve(parseMidi([0xa0, 36, 80])!, 'performance', m)).toBeNull()
    expect(resolve(parseMidi([0xd9, 70])!, 'performance', m)).toEqual({ target: 'padPressure', index: null, value: 70 })
    expect(resolve(parseMidi([0xd0, 70])!, 'performance', m)).toBeNull()
    expect(resolve(parseMidi([0xc9, 5])!, 'performance', m)).toEqual({ target: 'program', program: 5 })
    expect(resolve(parseMidi([0xc0, 5])!, 'performance', m)).toBeNull()
  })

  it('reads the DAW-mode controls Akai documents in its own scripts', () => {
    const m = DEFAULT_MAPPING
    const cc = (number: number, value: number) => resolve(parseMidi([0xb0, number, value])!, 'control', m)
    expect(cc(76, 127)).toEqual({ target: 'action', id: 'play' })
    expect(cc(76, 0)).toBeNull()
    expect(cc(77, 127)).toEqual({ target: 'action', id: 'record' })
    expect(cc(78, 127)).toEqual({ target: 'action', id: 'overdub' })
    expect(cc(73, 127)).toEqual({ target: 'action', id: 'undo' })
    expect(cc(74, 127)).toEqual({ target: 'action', id: 'loop' })
    expect(cc(82, 127)).toEqual({ target: 'action', id: 'tapTempo' })
    expect(cc(17, 127)).toEqual({ target: 'shift', on: true })
    expect(cc(17, 0)).toEqual({ target: 'shift', on: false })
    expect(cc(14, 1)).toEqual({ target: 'encoder', delta: 1 })
    expect(cc(14, 127)).toEqual({ target: 'encoder', delta: -1 })
    expect(cc(13, 127)).toEqual({ target: 'encoderPush' })
    expect(cc(80, 127)).toEqual({ target: 'step', direction: -1 })
    expect(cc(81, 127)).toEqual({ target: 'step', direction: 1 })
  })

  it('transport buttons never move a knob, and pads in CC mode win on their own channel', () => {
    const m = DEFAULT_MAPPING
    for (const number of [73, 74, 76, 77, 78]) {
      expect(resolve(parseMidi([0xb0, number, 127])!, 'control', m)?.target).toBe('action')
    }
    expect(resolve(parseMidi([0xb9, 24, 100])!, 'performance', m)).toEqual({ target: 'pad', index: 8, on: true, velocity: 100 })
  })

  it('learned transport bindings win over notes and only fire on press', () => {
    const press = parseMidi([0x90, 94, 127])!
    const mapping: Mapping = { ...DEFAULT_MAPPING, actions: { record: bindingFrom(press, 'control')! } }
    expect(resolve(press, 'control', mapping)).toEqual({ target: 'action', id: 'record' })
    expect(resolve(parseMidi([0x80, 94, 0])!, 'control', mapping)).toBeNull()
    expect(resolve(press, 'performance', mapping)).toMatchObject({ target: 'key' })
  })

  it('infers the octave from notes outside the 25-key window', () => {
    expect(inferOctave(60, 0)).toBe(0)
    expect(inferOctave(48, 0)).toBe(0)
    expect(inferOctave(72, 0)).toBe(0)
    expect(inferOctave(73, 0)).toBe(1)
    expect(inferOctave(96, 0)).toBe(2)
    expect(inferOctave(47, 0)).toBe(-1)
    expect(inferOctave(60, 2)).toBe(1)
    expect(inferOctave(0, 0)).toBe(-4)
  })

  it('measures tempo from 24 clock pulses per beat', () => {
    const pulses = Array.from({ length: 25 }, (_, i) => i * (500 / 24))
    expect(clockBpm(pulses)).toBeCloseTo(120)
    expect(clockBpm(pulses.slice(0, 10))).toBeNull()
  })
})

describe('device reports over SysEx (messages captured from a real MPK mini IV)', () => {
  const report = (...bytes: number[]) => {
    const message = parseAkaiSysex(bytes)
    return message && readDeviceReport(message)
  }

  it('reads bank changes', () => {
    expect(report(0xf0, 0x47, 0x00, 0x5d, 0x3a, 0x00, 0x01, 0x01, 0xf7)).toEqual({ kind: 'bank', bank: 1 })
    expect(report(0xf0, 0x47, 0x00, 0x5d, 0x3a, 0x00, 0x01, 0x00, 0xf7)).toEqual({ kind: 'bank', bank: 0 })
  })

  it('reads octave changes and converts them around a centre', () => {
    expect(report(0xf0, 0x47, 0x00, 0x5d, 0x3b, 0x00, 0x01, 0x04, 0xf7)).toEqual({ kind: 'octave', value: 4 })
    expect(report(0xf0, 0x47, 0x00, 0x5d, 0x3b, 0x00, 0x01, 0x05, 0xf7)).toEqual({ kind: 'octave', value: 5 })
    expect(octaveFromReport(4, 4)).toBe(0)
    expect(octaveFromReport(5, 4)).toBe(1)
    expect(octaveFromReport(0, 4)).toBe(-4)
    expect(octaveFromReport(4, 5)).toBe(-1)
  })

  it('reads the Chords and Scales mode reports', () => {
    expect(report(0xf0, 0x47, 0x00, 0x5d, 0x6a, 0x00, 0x03, 0x00, 0x25, 0x03, 0xf7)).toEqual({ kind: 'parameter', parameter: DEVICE_PARAM.chord, value: 3 })
    expect(report(0xf0, 0x47, 0x00, 0x5d, 0x6a, 0x00, 0x03, 0x00, 0x21, 0x05, 0xf7)).toEqual({ kind: 'parameter', parameter: DEVICE_PARAM.scale, value: 5 })
  })

  it('reads the pad mode set with SHIFT + PAD 4, 2 and 3', () => {
    expect(report(0xf0, 0x47, 0x00, 0x5d, 0x2a, 0x00, 0x01, 0x00, 0xf7)).toEqual({ kind: 'padMode', mode: 'Notes' })
    expect(report(0xf0, 0x47, 0x00, 0x5d, 0x2a, 0x00, 0x01, 0x01, 0xf7)).toEqual({ kind: 'padMode', mode: 'Prog Chng' })
    expect(report(0xf0, 0x47, 0x00, 0x5d, 0x2a, 0x00, 0x01, 0x02, 0xf7)).toEqual({ kind: 'padMode', mode: 'CC#' })
    expect(report(0xf0, 0x47, 0x00, 0x5d, 0x2a, 0x00, 0x01, 0x07, 0xf7)).toBeNull()
  })

  it('ignores the SHIFT + pad button CCs so they never move a knob or play a pad', () => {
    for (const role of ['performance', 'control'] as const) {
      for (const number of [33, 34, 35]) expect(resolve(parseMidi([0xb0, number, 127])!, role, DEFAULT_MAPPING)).toBeNull()
    }
  })

  it('rejects other vendors, truncated messages and unknown reports', () => {
    expect(parseAkaiSysex([0xf0, 0x41, 0x00, 0x5d, 0x3a, 0x00, 0x01, 0x01, 0xf7])).toBeNull()
    expect(parseAkaiSysex([0xf0, 0x47, 0x00, 0x5d, 0x3a, 0x00, 0x05, 0x01, 0xf7])).toBeNull()
    expect(report(0xf0, 0x47, 0x00, 0x5d, 0x19, 0x00, 0x00, 0xf7)).toBeNull()
  })
})

describe('midi learn', () => {
  it('assigns one knob per distinct controller even though a turning knob repeats its message', () => {
    let mapping = DEFAULT_MAPPING
    let target: LearnTarget | null = { type: 'knob', index: 0 }
    const turn = (controller: number) => {
      for (let i = 0; i < 20 && target; i++) {
        const step = learnStep(mapping, target, parseMidi([0xb0, controller, 40 + i])!, 'performance')
        if (step) {
          mapping = step.mapping
          target = step.next
        }
      }
    }
    turn(21)
    expect(target).toEqual({ type: 'knob', index: 1 })
    turn(22)
    expect(mapping.knobCCs.slice(0, 3)).toEqual([21, 22, 26])
    expect(target).toEqual({ type: 'knob', index: 2 })
  })

  it('learns pads in order and ends after the sixteenth', () => {
    const first = learnStep(DEFAULT_MAPPING, { type: 'pad', index: 0 }, parseMidi([0x92, 60, 100])!, 'performance')!
    expect(first.mapping.padNotes[0]).toBe(60)
    expect(first.mapping.padChannel).toBe(3)
    expect(learnStep(first.mapping, first.next!, parseMidi([0x92, 60, 100])!, 'performance')).toBeNull()
    expect(learnStep(DEFAULT_MAPPING, { type: 'pad', index: 15 }, parseMidi([0x92, 99, 1])!, 'performance')!.next).toBeNull()
  })

  it('binds a button on press only and does not reuse it for the next action', () => {
    const press = parseMidi([0xb0, 115, 127])!
    expect(learnStep(DEFAULT_MAPPING, { type: 'action', id: 'play' }, parseMidi([0xb0, 115, 0])!, 'control')).toBeNull()
    const step = learnStep(DEFAULT_MAPPING, { type: 'action', id: 'play' }, press, 'control')!
    expect(step.mapping.actions.play).toEqual({ kind: 'cc', channel: 1, number: 115, role: 'control' })
    expect(step.next).toEqual({ type: 'action', id: 'record' })
    expect(learnStep(step.mapping, step.next!, press, 'control')).toBeNull()
  })
})

describe('loop', () => {
  const note = (start: number, n = 60): LoopNote => ({ start, duration: 0.5, note: n, velocity: 0.8 })

  it('quantizes and wraps into the loop', () => {
    expect(quantizeBeat(1.13, 0.25, 16)).toBe(1.25)
    expect(quantizeBeat(15.95, 0.25, 16)).toBe(0)
    expect(quantizeBeat(-0.1, 0, 16)).toBeCloseTo(15.9)
    expect(quantizeBeat(15.99, 1 / 3, 16)).toBe(0)
  })

  it('finds note occurrences across loop repetitions', () => {
    const notes = [note(0), note(3.5)]
    expect(notesInWindow(notes, 3, 4.2, 4).map((n) => n.at)).toEqual([3.5, 4])
    expect(notesInWindow(notes, 7.5, 8, 4).map((n) => n.at)).toEqual([7.5])
    expect(notesInWindow(notes, 0, 12, 4)).toHaveLength(6)
    expect(notesInWindow(notes, 4, 4, 4)).toEqual([])
  })

  it('sets the loop length from the first take: at least 2 bars, and every bar played is kept', () => {
    expect(firstTakeBars(3, [0, 1, 2])).toBe(2)
    expect(firstTakeBars(6, [0, 1, 2])).toBe(2)
    expect(firstTakeBars(20.5, [0, 8, 19])).toBe(5)
    // Stopping just after a new bar starts does not add that bar.
    expect(firstTakeBars(16.4, [0, 12, 15.75])).toBe(4)
    expect(firstTakeBars(13.5, [0, 4])).toBe(4)
    // A note on the downbeat right after the last bar is the loop starting again.
    expect(firstTakeBars(12.3, [0, 12])).toBe(3)
    expect(firstTakeBars(12.3, [0, 12.25])).toBe(4)
    expect(firstTakeBars(200, [])).toBe(MAX_BARS)
  })

  it('accepts any whole number of bars up to the maximum in a song file', () => {
    const tracks = [{ id: 'drums', kind: 'drums', sound: '808', notes: [] }, { id: 'keys1', kind: 'keys', sound: 'epiano', notes: [] }]
    const song = (bars: number) => validateSong({ format: 'compas-song', bars, tracks })?.bars
    expect(song(5)).toBe(5)
    expect(song(MAX_BARS)).toBe(MAX_BARS)
    expect(song(0)).toBeUndefined()
    expect(song(MAX_BARS + 1)).toBeUndefined()
  })

  it('plays what is left of a note the scheduler reached late, and drops one that already ended', () => {
    expect(catchUp(10.5, 1, 10)).toEqual({ time: 10.5, seconds: 1 })
    expect(catchUp(9.6, 1, 10)).toEqual({ time: 10, seconds: expect.closeTo(0.6) })
    expect(catchUp(9, 1, 10)).toBeNull()
    expect(catchUp(9.98, 0.01, 10)).toBeNull()
  })

  it('moves selected notes onto the grid, wrapping around the loop, and leaves the rest alone', () => {
    const notes = [note(0.1), note(1), note(7.9)]
    expect(snapDelta(0.1, 0.3, 0.25, 8)).toBeCloseTo(0.4)
    expect(snapDelta(1, -0.1, 0.25, 8)).toBe(0)
    expect(snapDelta(1.13, 0, 0, 8)).toBeCloseTo(0)
    const moved = shiftNotes(notes, new Set([0, 2]), 0.4, 8)
    expect(moved.map((n) => +n.start.toFixed(3))).toEqual([0.5, 1, 0.3])
    expect(moved[1]).toBe(notes[1])
    expect(shiftNotes(notes, new Set([0]), -0.6, 8)[0].start).toBeCloseTo(7.5)
  })

  it('deletes selected notes and selects by time range', () => {
    const notes = [note(0), note(1), note(2), note(3)]
    expect(removeNotes(notes, new Set([1, 3])).map((n) => n.start)).toEqual([0, 2])
    expect(removeNotes(notes, new Set())).toHaveLength(4)
    expect(notesInRange(notes, 0.5, 2)).toEqual([1, 2])
    expect(notesInRange(notes, 2, 0.5)).toEqual([1, 2])
    expect(notesInRange(notes, 5, 6)).toEqual([])
  })

  it('resizes by trimming or repeating', () => {
    const notes = [note(0), note(6)]
    expect(resizeNotes(notes, 8, 4).map((n) => n.start)).toEqual([0])
    expect(resizeNotes(notes, 8, 16).map((n) => n.start)).toEqual([0, 6, 8, 14])
  })

  it('exports a format 1 MIDI file with a tempo track and clamps out-of-range pitches', () => {
    const tracks: Track[] = [
      { id: 'drums', kind: 'drums', sound: 'k', volume: 1, muted: false, notes: [note(0, 0)] },
      { id: 'keys', kind: 'keys', sound: 'p', volume: 1, muted: false, notes: [note(1, 140)] },
    ]
    const file = toMidiFile(tracks, 120, [36])
    expect(String.fromCharCode(...file.slice(0, 4))).toBe('MThd')
    expect([...file.slice(8, 14)]).toEqual([0, 1, 0, 3, 1, 224])
    expect([...file]).toContain(0x99)
    // Note-on on channel 0 must have pitch clamped to 127 (0x7f), never >= 0x80.
    const idx = file.indexOf(0x90)
    expect(file[idx + 1]).toBe(127)
  })

  it('validates and sanitizes imported song files', () => {
    expect(validateSong(null)).toBeNull()
    expect(validateSong({ format: 'other', tracks: [] })).toBeNull()
    expect(validateSong({ format: 'compas-song', tracks: [{ id: 'drums', kind: 'drums', sound: '808', volume: 1, muted: false, notes: [] }] })).toBeNull()

    const valid = validateSong({
      format: 'compas-song',
      bpm: 999,
      bars: 4,
      key: 14,
      scale: 'Maj',
      armed: 'missing',
      knobs: [0.5, -1, 2, 0.5, 0.2, 0, 0.8, 0.8],
      tracks: [
        { id: 'drums', kind: 'drums', sound: '808', volume: 1.5, muted: false, notes: [{ start: 18, duration: 0.25, note: 20, velocity: 2 }] },
        { id: 'keys1', kind: 'keys', sound: 'epiano', volume: 0.8, muted: true, knobs: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 1.4], notes: [{ start: 1, duration: 0.5, note: 60, velocity: 0.7 }] },
        { id: 'keys2', kind: 'keys', sound: 'pluck', volume: 0.8, muted: false, knobs: [0.5, 'x'], notes: [] },
      ],
    })!
    expect(valid).not.toBeNull()
    expect(valid.bpm).toBe(240)
    expect(valid.bars).toBe(4)
    expect(valid.key).toBe(2)
    expect(valid.armed).toBe('keys1')
    expect(valid.knobs).toEqual([0.5, 0, 1, 0.5, 0.2, 0, 0.8, 0.8])
    expect(valid.tracks[0].volume).toBe(1)
    expect(valid.tracks[0].notes[0]).toMatchObject({ start: 2, note: 15, velocity: 1 })
    // Each layer keeps its own knobs; a malformed set falls back to the shared ones.
    expect(valid.tracks[1].knobs).toEqual([0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 1])
    expect(valid.tracks[2].knobs).toBeUndefined()
  })
})

describe('editing a selection', () => {
  const note = (start: number, duration: number, pitch = 60): LoopNote => ({ start, duration, note: pitch, velocity: 0.8 })

  it('duplicates the selected notes right after them, on the next beat, half bar or bar', () => {
    const notes = [note(0, 0.5), note(0.5, 0.5), note(2, 1, 64)]
    const twoBeats = duplicateNotes(notes, new Set([0, 1]), 8)
    expect(twoBeats.added).toEqual([3, 4])
    expect(twoBeats.notes.slice(3).map((n) => n.start)).toEqual([1, 1.5])
    expect(twoBeats.notes.slice(0, 3)).toEqual(notes)

    // Notes spanning 3 beats are copied a whole bar later, where the pattern would repeat.
    const bar = duplicateNotes(notes, new Set([0, 1, 2]), 8)
    expect(bar.notes.slice(3).map((n) => n.start)).toEqual([4, 4.5, 6])
    expect(bar.notes[5]).toMatchObject({ duration: 1, note: 64 })
  })

  it('wraps duplicated notes that pass the loop end, like a move does', () => {
    const { notes } = duplicateNotes([note(4, 0.5), note(7, 1)], new Set([0, 1]), 8)
    expect(notes.slice(2).map((n) => n.start)).toEqual([0, 3])
  })

  it('stretches or shrinks the selected notes from their first start, leaving the rest alone', () => {
    const notes = [note(1, 0.5), note(2, 1), note(3, 0.25)]
    const longer = stretchNotes(notes, new Set([0, 1]), 2, 8)
    expect(longer.map((n) => [n.start, n.duration])).toEqual([[1, 1], [3, 2], [3, 0.25]])
    const shorter = stretchNotes(notes, new Set([0, 1]), 0.5, 8)
    expect(shorter.map((n) => [n.start, n.duration])).toEqual([[1, 0.25], [1.5, 0.5], [3, 0.25]])
  })

  it('keeps stretched notes inside the loop', () => {
    const stretched = stretchNotes([note(4, 2), note(6, 2)], new Set([0, 1]), 2, 8)
    expect(stretched.map((n) => [n.start, n.duration])).toEqual([[4, 4], [0, 4]])
  })
})

describe('groove sequencer', () => {
  const fresh = () => newGroove(['epiano', 'subbass', 'pluck'])

  it('starts with 4 drum tracks on kick, snare, closed hat and clap, then 3 synth tracks, in one empty part of 16 steps', () => {
    const groove = fresh()
    expect(groove.tracks.map((track) => track.kind)).toEqual(['drums', 'drums', 'drums', 'drums', 'synth', 'synth', 'synth'])
    expect(groove.tracks.slice(0, 4).map((track) => track.pad)).toEqual([0, 1, 2, 4])
    expect(groove.tracks.slice(4).map((track) => track.sound)).toEqual(['epiano', 'subbass', 'pluck'])
    expect(groove.parts).toHaveLength(1)
    expect(groove.parts[0]).toMatchObject({ name: 'A', length: 16 })
    expect(groove.part).toBe(0)
    expect(groove.song).toEqual([{ part: 0, repeats: 1 }])
    expect(partLength(groove)).toBe(16)
    for (let i = 0; i < groove.tracks.length; i++) {
      expect(stepsOf(groove, i)).toHaveLength(GROOVE_STEPS)
      expect(stepsOf(groove, i).every((step) => step === null)).toBe(true)
    }
  })

  it('toggles drum hits in the part being edited without touching the original', () => {
    const groove = fresh()
    const once = toggleHit(groove, 0, 4, 0.9)
    expect(stepsOf(once, 0)[4]).toEqual({ notes: [], velocity: 0.9, gate: 1 })
    expect(stepsOf(groove, 0)[4]).toBeNull()
    expect(stepsOf(toggleHit(once, 0, 4), 0)[4]).toBeNull()
    // A step past 64 is ignored.
    expect(toggleHit(groove, 0, 64)).toBe(groove)
  })

  it('stores a note or a chord on a synth step, and clears it with no notes', () => {
    const chord = setStepNotes(fresh(), 4, 0, [64, 60, 67, 60], 0.7)
    expect(stepsOf(chord, 4)[0]).toEqual({ notes: [60, 64, 67], velocity: 0.7, gate: 1 })
    expect(stepsOf(setStepNotes(chord, 4, 0, []), 4)[0]).toBeNull()
    expect(stepsOf(clearStep(chord, 4, 0), 4)[0]).toBeNull()
    expect(stepsOf(clearTrack(chord, 4), 4).every((step) => step === null)).toBe(true)
  })

  it('writes a synth step into another part when told which, as a live recording in Song mode does', () => {
    const groove = addPart(fresh())
    const written = setStepNotes(groove, 4, 2, [62], 0.8, 1, 0)
    expect(stepsOf(written, 4, 0)[2]).toEqual({ notes: [62], velocity: 0.8, gate: 1 })
    expect(stepsOf(written, 4, 1)[2]).toBeNull()
    expect(setStepNotes(groove, 4, 2, [62], 0.8, 1, 7)).toBe(groove)
  })

  it('reads one page of 16 steps of a track for the pads, up to four pages in a 64-step part', () => {
    const groove = toggleHit(toggleHit(setPartLength(fresh(), 64), 1, 3), 1, 52)
    expect(partLength(groove)).toBe(64)
    expect(pageSteps(groove, 1, 0).flatMap((on, i) => (on ? [i] : []))).toEqual([3])
    expect(pageSteps(groove, 1, 3).flatMap((on, i) => (on ? [i] : []))).toEqual([4])
    // Only 16, 32 and 64 are lengths.
    expect(setPartLength(groove, 48 as never)).toBe(groove)
  })

  it('adds parts as empty or as a copy, appends each to the song, and edits only the part being edited', () => {
    let groove = toggleHit(fresh(), 0, 0)
    groove = addPart(groove)
    expect(groove.parts.map((part) => part.name)).toEqual(['A', 'B'])
    expect(groove.part).toBe(1)
    expect(groove.song).toEqual([{ part: 0, repeats: 1 }, { part: 1, repeats: 1 }])
    expect(stepsOf(groove, 0)[0]).toBeNull()
    groove = toggleHit(groove, 0, 8)
    expect(stepsOf(groove, 0, 0)[0]).not.toBeNull()
    expect(stepsOf(groove, 0, 0)[8]).toBeNull()
    groove = addPart(setPartLength(groove, 32), 1)
    expect(groove.parts[2]).toMatchObject({ name: 'C', length: 32 })
    expect(stepsOf(groove, 0, 2)[8]).not.toBeNull()
    expect(groove.parts[2].steps).not.toBe(groove.parts[1].steps)
    expect(renamePart(groove, 2, '  Chorus  ').parts[2].name).toBe('Chorus')
    expect(renamePart(groove, 2, '   ').parts[2].name).toBe('C')
    expect(selectPart(groove, 0).part).toBe(0)
    expect(selectPart(groove, 9)).toBe(groove)
    let full = fresh()
    for (let i = 0; i < 10; i++) full = addPart(full)
    expect(full.parts).toHaveLength(MAX_PARTS)
  })

  it('removes a part with its slots, keeping at least one part and one slot', () => {
    let groove = addPart(addPart(fresh()))
    groove = addSlot(groove, 0)
    expect(groove.song.map((slot) => slot.part)).toEqual([0, 1, 2, 0])
    const without = removePart(groove, 1)
    expect(without.parts.map((part) => part.name)).toEqual(['A', 'C'])
    expect(without.song.map((slot) => slot.part)).toEqual([0, 1, 0])
    expect(without.part).toBe(1)
    const single = removePart(removePart(without, 0), 0)
    expect(single.parts).toHaveLength(1)
    expect(single.song).toEqual([{ part: 0, repeats: 1 }])
  })

  it('arranges the song: add, move, repeat and remove slots', () => {
    let groove = addPart(fresh())
    groove = addSlot(groove, 0)
    groove = moveSlot(groove, 2, -1)
    expect(groove.song.map((slot) => slot.part)).toEqual([0, 0, 1])
    groove = setRepeats(groove, 0, 3)
    expect(groove.song[0].repeats).toBe(3)
    expect(setRepeats(groove, 0, 40).song[0].repeats).toBe(MAX_REPEATS)
    expect(setRepeats(groove, 0, 0).song[0].repeats).toBe(1)
    expect(moveSlot(groove, 0, -1)).toBe(groove)
    groove = removeSlot(groove, 1)
    expect(groove.song).toEqual([{ part: 0, repeats: 3 }, { part: 1, repeats: 1 }])
    expect(removeSlot(removeSlot(groove, 0), 0).song).toHaveLength(1)
  })

  it('places an absolute sixteenth in the part being edited, or in the song, which starts over at its end', () => {
    // A: 16 steps twice, B: 32 steps once. The song is 64 sixteenths.
    let groove = addPart(setRepeats(fresh(), 0, 2))
    groove = setPartLength(groove, 32)
    expect(songSteps(groove)).toBe(64)
    expect(positionAt(groove, 17, 'part')).toEqual({ slot: -1, part: 1, step: 17 })
    expect(positionAt(groove, 40, 'part')).toEqual({ slot: -1, part: 1, step: 8 })
    expect(positionAt(groove, 0, 'song')).toEqual({ slot: 0, part: 0, step: 0 })
    expect(positionAt(groove, 20, 'song')).toEqual({ slot: 0, part: 0, step: 4 })
    expect(positionAt(groove, 33, 'song')).toEqual({ slot: 1, part: 1, step: 1 })
    expect(positionAt(groove, 64 + 5, 'song')).toEqual({ slot: 0, part: 0, step: 5 })
    expect(slotStart(groove, 1)).toBe(32)
  })

  it('lists the events of a window of sixteenths, repeating the part and skipping muted tracks', () => {
    let groove = toggleHit(fresh(), 0, 0)
    groove = setStepNotes(groove, 4, 2, [60], 0.6, 2)
    groove = toggleHit(groove, 1, 15)
    const events = grooveEvents(groove, 14, 19, 'part')
    expect(events.map((event) => [event.step, event.track.id, event.notes, event.part])).toEqual([
      [15, groove.tracks[1].id, [1], 0],
      [16, groove.tracks[0].id, [0], 0],
      [18, groove.tracks[4].id, [60], 0],
    ])
    expect(events[2]).toMatchObject({ velocity: 0.6, gate: 2 })
    // Steps past the part's length never play.
    expect(grooveEvents(toggleHit(groove, 2, 20), 0, 32, 'part').some((event) => event.track === groove.tracks[2])).toBe(false)
    const muted = patchTrack(groove, 0, { muted: true })
    expect(grooveEvents(muted, 0, 16, 'part').some((event) => event.track.id === groove.tracks[0].id)).toBe(false)
  })

  it('holds a note that repeats on consecutive steps instead of playing it again', () => {
    let groove = setStepNotes(fresh(), 4, 0, [60], 0.6)
    groove = setStepNotes(groove, 4, 1, [60])
    groove = setStepNotes(groove, 4, 2, [60, 64], 0.9, 2)
    groove = setStepNotes(groove, 4, 4, [64])
    const events = grooveEvents(groove, 0, 8, 'part').map((event) => [event.step, event.notes, event.velocity, event.gate])
    // 60 lasts steps 0-3 at the first step's velocity; 64 starts on step 2 and runs on through step 4.
    expect(events).toEqual([[0, [60], 0.6, 4], [2, [64], 0.9, 3]])
    // A window that starts inside a held note does not start it again.
    expect(grooveEvents(groove, 1, 2, 'part')).toEqual([])
  })

  it('plays a step apart again once it is split from the step before it', () => {
    let groove = setStepNotes(fresh(), 4, 0, [60])
    groove = setStepNotes(groove, 4, 1, [60])
    groove = setStepNotes(groove, 4, 2, [60])
    expect(heldNotes(stepsOf(groove, 4), 1)).toEqual([60])
    groove = toggleSplit(groove, 4, 1)
    expect(heldNotes(stepsOf(groove, 4), 1)).toEqual([])
    expect(grooveEvents(groove, 0, 3, 'part').map((event) => [event.step, event.gate])).toEqual([[0, 1], [1, 2]])
    // Changing the step's notes keeps it split; joining it again holds the note across all three.
    groove = setStepNotes(groove, 4, 1, [60], 0.5)
    expect(stepsOf(groove, 4)[1]?.split).toBe(true)
    groove = toggleSplit(groove, 4, 1)
    expect(grooveEvents(groove, 0, 3, 'part').map((event) => [event.step, event.gate])).toEqual([[0, 3]])
    // The split survives a save; a step with no note before it has nothing to split from.
    expect(validateGroove(JSON.parse(JSON.stringify(toggleSplit(groove, 4, 2))))?.parts[0].steps[4][2]?.split).toBe(true)
    expect(heldNotes(stepsOf(groove, 4), 0)).toEqual([])
  })

  it('holds a note recorded long enough to reach into the next step, and only the notes a chord shares', () => {
    // A live take: the first C held into the second step, which plays C again.
    let groove = setStepNotes(fresh(), 4, 0, [60], 0.8, 2)
    groove = setStepNotes(groove, 4, 1, [60])
    expect(grooveEvents(groove, 0, 4, 'part').map((event) => [event.step, event.notes, event.gate])).toEqual([[0, [60], 2]])
    // C E then E G: E is held, G starts on the second step.
    groove = setStepNotes(clearStep(groove, 4, 0), 4, 0, [60, 64])
    groove = setStepNotes(groove, 4, 1, [64, 67])
    expect(heldNotes(stepsOf(groove, 4), 1)).toEqual([64])
    expect(grooveEvents(groove, 0, 4, 'part').map((event) => [event.step, event.notes, event.gate])).toEqual([[0, [60], 1], [0, [64], 2], [1, [67], 1]])
  })

  it('holds repeated notes in parts of 32 and 64 steps too, past the first bar', () => {
    for (const length of [32, 64] as const) {
      let groove = setPartLength(fresh(), length)
      for (const step of [4, 5, 6, 7, length - 3, length - 2]) groove = setStepNotes(groove, 4, step, [64])
      expect(grooveEvents(groove, 0, length * 2, 'part').map((event) => [event.step, event.gate])).toEqual([
        [4, 4], [length - 3, 2], [length + 4, 4], [2 * length - 3, 2],
      ])
    }
  })

  it('starts a held note again at the start of every pass of a part, so edits are heard on the next one', () => {
    let groove = fresh()
    for (let step = 0; step < 16; step++) groove = setStepNotes(groove, 4, step, [60])
    expect(grooveEvents(groove, 0, 32, 'part').map((event) => [event.step, event.gate])).toEqual([[0, 16], [16, 16]])
    // In a song, a note at the end of one part and the start of the next is played again.
    groove = setStepNotes(addPart(groove), 4, 0, [60])
    expect(grooveEvents(groove, 0, 32, 'song').map((event) => [event.step, event.part, event.gate])).toEqual([[0, 0, 16], [16, 1, 1]])
  })

  it('plays the song part after part', () => {
    // A has a kick on step 0, B a snare on step 0; the song is A then B.
    let groove = toggleHit(fresh(), 0, 0)
    groove = toggleHit(addPart(groove), 1, 0)
    const song = grooveEvents(groove, 0, 64, 'song').map((event) => [event.step, event.track.id, event.part])
    expect(song).toEqual([[0, 'drum1', 0], [16, 'drum2', 1], [32, 'drum1', 0], [48, 'drum2', 1]])
    // In Part mode only the part being edited plays.
    expect(grooveEvents(groove, 0, 32, 'part').map((event) => event.track.id)).toEqual(['drum2', 'drum2'])
  })

  it('opens a pattern saved before parts existed as a one-part song with the same hits', () => {
    const steps = (filled: Record<number, unknown>) => Array.from({ length: 32 }, (_, i) => filled[i] ?? null)
    const old = {
      length: 32,
      kit: '808',
      tracks: [
        { id: 'drum1', kind: 'drums', pad: 0, sound: '', muted: false, steps: steps({ 0: { notes: [], velocity: 0.8, gate: 1 }, 20: { notes: [], velocity: 0.5, gate: 1 } }) },
        { id: 'drum2', kind: 'drums', pad: 1, sound: '', muted: true, steps: steps({}) },
        { id: 'synth1', kind: 'synth', pad: 0, sound: 'epiano', muted: false, knobs: [0.5, 0.1, 0, 0.45, 0.25, 0.1, 0.8], steps: steps({ 3: { notes: [60, 64], velocity: 0.7, gate: 4 } }) },
      ],
    }
    const groove = validateGroove(JSON.parse(JSON.stringify(old)))!
    expect(groove.kit).toBe('808')
    expect(groove.tracks.map((track) => [track.id, track.kind, track.pad, track.sound, track.muted])).toEqual([
      ['drum1', 'drums', 0, '', false],
      ['drum2', 'drums', 1, '', true],
      ['synth1', 'synth', 0, 'epiano', false],
    ])
    expect(groove.parts[0].knobs).toEqual([null, null, [0.5, 0.1, 0, 0.45, 0.25, 0.1, 0.8]])
    expect(groove.tracks[0]).not.toHaveProperty('steps')
    expect(groove.parts).toHaveLength(1)
    expect(groove.parts[0]).toMatchObject({ name: 'A', length: 32 })
    expect(groove.song).toEqual([{ part: 0, repeats: 1 }])
    expect(stepsOf(groove, 0)[0]).toEqual({ notes: [], velocity: 0.8, gate: 1 })
    expect(stepsOf(groove, 0)[20]).toEqual({ notes: [], velocity: 0.5, gate: 1 })
    expect(stepsOf(groove, 2)[3]).toEqual({ notes: [60, 64], velocity: 0.7, gate: 4 })
    expect(stepsOf(groove, 0).filter(Boolean)).toHaveLength(2)
    expect(stepsOf(groove, 0)).toHaveLength(GROOVE_STEPS)
  })

  it('validates a saved song of parts and brings what does not fit back in', () => {
    expect(validateGroove(null)).toBeNull()
    expect(validateGroove({ kit: '808', tracks: [], parts: [] })).toBeNull()
    let saved = setStepNotes(toggleHit(fresh(), 0, 1), 4, 3, [60, 64])
    saved = setRepeats(renamePart(addSlot(addPart(saved), 0), 1, 'Chorus'), 2, 4)
    expect(validateGroove(JSON.parse(JSON.stringify(saved)))).toEqual(saved)
    const broken = JSON.parse(JSON.stringify(saved))
    broken.parts[0].length = 24
    broken.parts[0].name = 7
    broken.tracks[0].pad = 40
    broken.parts[0].steps[4][3] = { notes: [60, 500, 'x'], velocity: 3, gate: 99 }
    broken.parts[0].steps[5] = 'nope'
    broken.song = [{ part: 9, repeats: 2 }, { part: 1, repeats: 99 }, 'x']
    broken.part = 5
    const fixed = validateGroove(broken)!
    expect(fixed.parts[0].length).toBe(16)
    expect(fixed.parts[0].name).toBe('A')
    expect(fixed.tracks[0].pad).toBe(15)
    expect(fixed.parts[0].steps[4][3]).toEqual({ notes: [60, 127], velocity: 1, gate: GROOVE_STEPS })
    expect(fixed.parts[0].steps[5].every((step) => step === null)).toBe(true)
    expect(fixed.song).toEqual([{ part: 1, repeats: MAX_REPEATS }])
    expect(fixed.part).toBe(0)
    // A part missing steps for a track gets empty steps; no valid slot leaves a song of the first part.
    delete broken.parts[1].steps
    broken.song = []
    const healed = validateGroove(broken)!
    expect(healed.parts[1].steps).toHaveLength(healed.tracks.length)
    expect(healed.song).toEqual([{ part: 0, repeats: 1 }])
  })

  it('keeps the song pointing at the same parts when a broken part is dropped', () => {
    const tracks = [{ id: 'drum1', kind: 'drums', pad: 0, sound: '', muted: false }]
    const raw = { kit: '808', tracks, parts: [{ name: 'A', length: 16 }, null, { name: 'C', length: 32 }], song: [{ part: 2, repeats: 2 }, { part: 1, repeats: 1 }], part: 2 }
    const groove = validateGroove(raw)!
    expect(groove.parts.map((part) => part.name)).toEqual(['A', 'C'])
    expect(groove.song).toEqual([{ part: 1, repeats: 2 }])
    expect(groove.part).toBe(1)
  })
})

describe('groove knobs per part', () => {
  const loud = [0.5, 0, 0, 0.5, 0.2, 0, 0.9]
  const soft = [0.5, 0, 0, 0.5, 0.2, 0, 0.2]
  const twoParts = () => addPart(setPartKnobs(newGroove(['epiano']), 4, loud))

  it('keeps a knob change in the part being edited only', () => {
    const groove = setPartKnobs(selectPart(twoParts(), 0), 4, soft)
    expect(partKnobs(groove, 4, 0)).toEqual(soft)
    expect(partKnobs(groove, 4, 1)).toEqual(loud)
    expect(partKnobs(groove, 0, 0)).toBeNull()
  })

  it('starts a new part, empty or a copy, on the knobs of the part being edited, then lets each go its own way', () => {
    const empty = twoParts()
    expect(empty.part).toBe(1)
    expect(stepsOf(empty, 4, 1).every((step) => step === null)).toBe(true)
    expect(partKnobs(empty, 4, 1)).toEqual(loud)
    const copy = addPart(selectPart(empty, 0), 0)
    expect(partKnobs(copy, 4, 2)).toEqual(loud)
    const edited = setPartKnobs(copy, 4, soft)
    expect(partKnobs(edited, 4, 2)).toEqual(soft)
    expect(partKnobs(edited, 4, 0)).toEqual(loud)
    expect(partKnobs(edited, 4, 1)).toEqual(loud)
  })

  it('syncs one track, or every track, from the part being edited to all the others', () => {
    let groove = twoParts()
    groove = setPartKnobs(groove, 4, soft)
    groove = setPartKnobs(groove, 0, soft)
    groove = addPart(selectPart(groove, 0))
    groove = selectPart(groove, 1)
    const track = syncKnobs(groove, 4)
    expect([0, 1, 2].map((part) => partKnobs(track, 4, part))).toEqual([soft, soft, soft])
    expect([0, 1, 2].map((part) => partKnobs(track, 0, part))).toEqual([null, soft, null])
    const all = syncKnobs(groove)
    expect([0, 1, 2].map((part) => partKnobs(all, 0, part))).toEqual([soft, soft, soft])
    // A copy, not a shared array: the parts stay independent after a sync.
    expect(partKnobs(setPartKnobs(all, 0, loud, 0), 0, 2)).toEqual(soft)
  })

  it('changes a track in every part from each part’s own knobs', () => {
    const groove = mapTrackKnobs(setPartKnobs(twoParts(), 4, soft), 4, (knobs, part) => [part, 0, 0, 0, 0, 0, knobs?.[6] ?? 1])
    expect(partKnobs(groove, 4, 0)).toEqual([0, 0, 0, 0, 0, 0, 0.9])
    expect(partKnobs(groove, 4, 1)).toEqual([1, 0, 0, 0, 0, 0, 0.2])
  })

  it('tells where a different part starts playing in Song mode', () => {
    let groove = addPart(setPartLength(newGroove(['epiano']), 32))
    groove = addSlot(selectPart(groove, 0), 0)
    // Song: A (32 steps), B (16), A (32); starting over at 80 goes from A to A, no change.
    expect(partChanges(groove, 0, 100, 'song')).toEqual([{ step: 0, part: 0 }, { step: 32, part: 1 }, { step: 48, part: 0 }])
    expect(partChanges(groove, 33, 48, 'song')).toEqual([])
    expect(partChanges(groove, 0, 40, 'part')).toEqual([{ step: 0, part: 0 }])
  })

  it('opens a song saved with knobs on its tracks with those knobs in every part, and keeps saved part knobs', () => {
    const old = JSON.parse(JSON.stringify(addPart(newGroove(['epiano']))))
    old.tracks[4].knobs = loud
    for (const part of old.parts) delete part.knobs
    const opened = validateGroove(old)!
    expect([0, 1].map((part) => partKnobs(opened, 4, part))).toEqual([loud, loud])
    expect(opened.tracks[4]).not.toHaveProperty('knobs')
    expect(partKnobs(opened, 0, 0)).toBeNull()
    const saved = JSON.parse(JSON.stringify(setPartKnobs(selectPart(opened, 1), 4, soft)))
    saved.parts[0].knobs[0] = [2, 'x']
    const again = validateGroove(saved)!
    expect([0, 1].map((part) => partKnobs(again, 4, part))).toEqual([loud, soft])
    expect(partKnobs(again, 0, 0)).toBeNull()
    expect(partKnobs(validateGroove({ ...saved, parts: [{ ...saved.parts[0], knobs: [[2, 2, 2, 2, 2, 2, -1]] }] })!, 0, 0)).toEqual([1, 1, 1, 1, 1, 1, 0])
  })
})

describe('step edit', () => {
  const hit = (start: number, note: number): LoopNote => ({ start, duration: 0.25, note, velocity: 0.9 })
  const kicks = [hit(0, 0), hit(1, 0), hit(4.5, 0), hit(0.5, 1)]

  it('reads the 16 sixteenths of one bar for one pad', () => {
    const bar0 = drumSteps(kicks, 0, 0, 8)
    expect(bar0).toHaveLength(16)
    expect(bar0.flatMap((on, step) => (on ? [step] : []))).toEqual([0, 4])
    expect(drumSteps(kicks, 0, 1, 8).flatMap((on, step) => (on ? [step] : []))).toEqual([2])
    expect(drumSteps(kicks, 1, 0, 8).flatMap((on, step) => (on ? [step] : []))).toEqual([2])
  })

  it('counts a hit played a little off the grid for its nearest step, wrapping at the loop end', () => {
    expect(drumSteps([hit(0.95, 0)], 0, 0, 8)[4]).toBe(true)
    expect(drumSteps([hit(7.95, 0)], 0, 0, 8)[0]).toBe(true)
    expect(drumSteps([hit(7.95, 0)], 0, 1, 8).some(Boolean)).toBe(false)
  })

  it('adds a hit on an empty step, exactly on the grid, and keeps the notes in time order', () => {
    const notes = toggleDrumStep(kicks, 0, 1, 3, 8)
    expect(notes).toHaveLength(5)
    expect(notes).toContainEqual({ start: 4.75, duration: 0.25, note: 0, velocity: 0.8 })
    expect(notes.map((note) => note.start)).toEqual([...notes.map((note) => note.start)].sort((a, b) => a - b))
  })

  it('removes every hit of that pad on a filled step and leaves other pads alone', () => {
    const notes = toggleDrumStep([...kicks, hit(0.02, 0)], 0, 0, 0, 8)
    expect(notes.filter((note) => note.note === 0).map((note) => note.start)).toEqual([1, 4.5])
    expect(notes).toContainEqual(hit(0.5, 1))
  })
})

describe('timing assist', () => {
  const played = (start: number, duration: number, n = 60, velocity = 0.8): LoopNote => ({ start, duration, note: n, velocity })

  it('puts a late note on the grid and rounds its length to whole steps', () => {
    expect(placeNote([], played(1.09, 0.6), 0.25, 8)).toEqual([played(1, 0.5)])
  })

  it('pulls a hit that is a bit off onto the beat, but keeps a sixteenth you land on', () => {
    expect(magneticBeat(1.16, 0.25)).toBe(1)
    expect(magneticBeat(1.25, 0.25)).toBe(1.25)
    expect(magneticBeat(1.22, 0.25)).toBe(1.25)
    expect(magneticBeat(1.4, 0.25)).toBe(1.5)
    expect(magneticBeat(0.3, 1 / 3)).toBeCloseTo(1 / 3)
    expect(magneticBeat(15.9, 0.25)).toBe(16)
  })

  it('takes out a drift: the loop.compas.json drums ran a sixteenth late, then on time, then early', () => {
    // Saved as 0.25, 1.25 … 10.25, 11, 12, 13, 13.75, 14.75, 15.75: a steady pulse played late, then early.
    const raw = [0.2, 1.2, 2.2, 3.2, 4.2, 5.2, 6.2, 7.2, 8.2, 9.2, 10.2, 11, 12, 13.02, 13.8, 14.8, 15.8]
    expect(steadyTiming(raw).map((b) => magneticBeat(b, 0.25))).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16])
  })

  it('leaves runs of sixteenths and on-time playing alone', () => {
    const run = [0, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2.27, 2.5, 2.75, 3]
    expect(steadyTiming(run)).toEqual(run)
    const onTime = [0, 1.02, 1.5, 2, 3, 3.5]
    expect(steadyTiming(onTime)).toEqual(onTime)
  })

  it('fixes a whole take: drift out, hits on the beat, an outlier back into the bar pattern', () => {
    const hit = (start: number, note = 0) => ({ start, duration: 0.25, note, velocity: 1 })
    const drifting = [0.2, 1.2, 2.2, 3.2, 4.2, 5.2, 6.2, 7.2].map((b) => hit(b))
    expect(assistTake([], drifting, 0.25, 8, true).map((n) => n.start).sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
    // The kick sits on beat 1 of bars 1-3; in bar 4 it came out on the "a" of the beat before.
    const base = [0, 4, 8].map((start) => played(start, 0.25, 0, 1))
    expect(assistTake(base, [hit(11.75)], 0.25, 16, true).map((n) => n.start).sort((a, b) => a - b)).toEqual([0, 4, 8, 12])
    // A run of sixteenths (the MPK arpeggiator) played a little late stays on its sixteenths.
    const run = [0.35, 0.6, 0.85, 1.1, 1.35, 1.6].map((b, i) => hit(b, 60 + i))
    expect(assistTake([], run, 0.25, 8).map((n) => n.start)).toEqual([0.25, 0.5, 0.75, 1, 1.25, 1.5])
    // Without a pattern to follow, the same hit stays where it was played.
    expect(assistTake([], [hit(11.75)], 0.25, 16, true).map((n) => n.start)).toEqual([11.75])
  })

  it('uses a 1/16 grid when Quantize is off', () => {
    expect(placeNote([], played(1.13, 0.2), 0, 8)).toEqual([played(1.25, 0.25)])
  })

  it('never makes a note shorter than one step', () => {
    expect(placeNote([], played(2, 0.05), 0.5, 8)[0].duration).toBe(0.5)
  })

  it('stretches a note that stops just short of the next one', () => {
    const out = placeNote([played(1, 0.5, 64)], played(0, 0.75), 0.25, 8)
    expect(out[1]).toEqual(played(0, 1))
  })

  it('leaves a deliberate rest alone', () => {
    const out = placeNote([played(2, 0.5, 64)], played(0, 1), 0.25, 8)
    expect(out[1].duration).toBe(1)
  })

  it('cuts a note where the same pitch plays again, also across the loop end', () => {
    expect(placeNote([played(1, 0.5)], played(0, 2), 0.25, 8)[1].duration).toBe(1)
    expect(placeNote([played(0.5, 0.5)], played(7.5, 2), 0.25, 8)[1]).toEqual(played(7.5, 1))
  })

  it('cuts an earlier note of the same pitch that is still ringing', () => {
    const out = placeNote([played(0, 4)], played(2, 1), 0.25, 8)
    expect(out).toEqual([played(0, 2), played(2, 1)])
  })

  it('keeps only the louder of two hits on the same step', () => {
    expect(placeNote([played(1, 0.5, 60, 0.9)], played(1.05, 0.5, 60, 0.4), 0.25, 8)).toEqual([played(1, 0.5, 60, 0.9)])
    expect(placeNote([played(1, 0.5, 60, 0.4)], played(0.97, 0.5, 60, 0.9), 0.25, 8)).toEqual([played(1, 0.5, 60, 0.9)])
  })

  it('only snaps drum hits, their length is ignored on playback', () => {
    expect(placeNote([played(0, 0.1, 3)], played(0.9, 0.1, 2), 0.25, 8, true)).toEqual([played(0, 0.1, 3), played(1, 0.1, 2)])
  })

  it('tidies a whole take in time order', () => {
    const take = [played(1.1, 0.3, 64), played(0.05, 0.8, 60), played(0.95, 0.2, 60, 0.5)]
    expect(tidyNotes(take, 0.25, 8)).toEqual([played(0, 1, 60), played(1, 0.25, 60, 0.5), played(1, 0.25, 64)])
  })

  it('stretches the previous note when the next one arrives later', () => {
    expect(placeNote([played(0, 0.75)], played(1, 0.5, 64), 0.25, 8)[0].duration).toBe(1)
    expect(placeNote([played(0, 0.5)], played(2, 0.5, 64), 0.25, 8)[0].duration).toBe(0.5)
  })
})

describe('lesson evaluation', () => {
  it('scores timing and reports the tendency', () => {
    const perfect = evaluateTiming([0, 1, 2, 3], [0, 1, 2, 3], 120)
    expect(perfect).toMatchObject({ matched: 4, missed: 0, extra: 0, score: 100, tendency: 'steady' })
    const rushed = evaluateTiming([-0.1, 0.9, 1.9], [0, 1, 2, 3], 120)
    expect(rushed).toMatchObject({ matched: 3, missed: 1, tendency: 'early' })
    expect(rushed.meanOffsetMs).toBeCloseTo(-50)
    expect(rushed.score).toBeLessThan(75)
    expect(evaluateTiming([0, 0.5, 1], [0, 1], 120).extra).toBe(1)
    expect(evaluateTiming([], [0, 1], 120).score).toBe(0)
  })

  it('judges soft-and-loud playing and recognises Full Level', () => {
    expect(evaluateDynamics([0.5, 0.9, 0.6], 0.18)).toMatchObject({ softest: 0.5, hardest: 0.9, enough: true, fullLevel: false })
    expect(evaluateDynamics([0.8, 0.9, 0.85], 0.18)).toMatchObject({ enough: false, fullLevel: false })
    expect(evaluateDynamics([1, 1, 1, 1], 0.18)).toMatchObject({ enough: false, fullLevel: true })
    expect(evaluateDynamics([1, 1], 0.18).fullLevel).toBe(false)
  })

  it('starts a new attempt once the previous one is full, so a failed attempt can be retried', () => {
    let attempt: number[] = []
    for (const v of [0.9, 0.9, 0.9]) attempt = addToAttempt(attempt, v, 3)
    expect(attempt).toEqual([0.9, 0.9, 0.9])
    expect(evaluateDynamics(attempt, 0.16).enough).toBe(false)
    attempt = addToAttempt(attempt, 0.5, 3)
    expect(attempt).toEqual([0.5])
    for (const v of [0.9, 0.5]) attempt = addToAttempt(attempt, v, 3)
    expect(evaluateDynamics(attempt, 0.16).enough).toBe(true)
  })

  it('follows note sequences by pitch class and detects held chords', () => {
    expect(advanceSequence(0, 72, [60, 62])).toEqual({ position: 1, correct: true })
    expect(advanceSequence(1, 61, [60, 62])).toEqual({ position: 0, correct: false })
    expect(holdsChord([48, 64, 67], [60, 64, 67])).toBe(true)
    expect(holdsChord([60, 64], [60, 64, 67])).toBe(false)
  })
})

describe('coach', () => {
  const base: CoachContext = {
    recentKeys: [],
    recentPads: [],
    tracks: [
      { id: 'drums', kind: 'drums', sound: 'k', volume: 1, muted: false, notes: [] },
      { id: 'a', kind: 'keys', sound: 'p', volume: 1, muted: false, notes: [] },
      { id: 'b', kind: 'keys', sound: 'p', volume: 1, muted: false, notes: [] },
    ],
    bassTracks: [],
    key: 0,
    scale: 'Maj',
    scaleOn: false,
    chordOn: false,
    arpOn: false,
    playing: false,
    metronome: false,
    quantizeOn: false,
    lastTakeOffsetMs: null,
    deviceConnected: false,
    lessonsDone: 0,
    lessonsEnabled: true,
  }
  const keys = (notes: number[], velocity = 0.7) => notes.map((note, i) => ({ note, velocity: velocity + (i % 5) * 0.08, time: i * 100 }))
  const withNotes = (ctx: CoachContext, id: string, notes: number[]): CoachContext => ({
    ...ctx,
    tracks: ctx.tracks.map((t) => (t.id === id ? { ...t, notes: notes.map((n, i) => ({ start: i, duration: 1, note: n, velocity: 0.8 })) } : t)),
  })

  it('never points to the lessons when they are turned off in Setup', () => {
    expect(suggest({ ...base, lessonsEnabled: false })).toEqual({ id: 'startFree' })
    expect(suggest({ ...base, lessonsDone: 3 })).toEqual({ id: 'startHere' })
  })

  it('walks a beginner from nothing to a full loop', () => {
    expect(suggest(base)).toEqual({ id: 'startHere', action: 'openLessons' })
    const offScale = { ...base, recentKeys: keys([61, 63, 66, 68, 70, 61, 63, 66, 68, 70, 60, 62]) }
    expect(suggest(offScale)).toEqual({ id: 'tryScale', action: 'scaleOn' })
    const played = { ...base, recentPads: keys([0, 1]) }
    expect(suggest(played).id).toBe('addDrums')
    const drums = withNotes(played, 'drums', [0, 1, 0, 1])
    expect(suggest(drums)).toEqual({ id: 'tryChordMode', action: 'chordOn' })
    const chords = withNotes(drums, 'a', [60, 64, 67])
    expect(suggest(chords)).toEqual({ id: 'addBass', action: 'armNextTrack' })
    const bass = withNotes(chords, 'b', [36, 43])
    expect(suggest(bass).id).toBe('tryArp')
  })

  it('counts a layer played with a bass instrument as the bass, even on the middle keys', () => {
    const drums = withNotes({ ...base, recentPads: keys([0]) }, 'drums', [0, 1])
    const chords = withNotes(drums, 'a', [60, 64, 67])
    const bassOnMiddleKeys = withNotes(chords, 'b', [48, 55])
    expect(suggest(bassOnMiddleKeys).id).toBe('addBass')
    expect(suggest({ ...bassOnMiddleKeys, bassTracks: ['b'] }).id).not.toBe('addBass')
  })

  it('addresses loose timing before anything else that builds the loop', () => {
    const loose = { ...base, recentPads: keys([0]), lastTakeOffsetMs: 70 }
    expect(suggest(loose)).toEqual({ id: 'useMetronome', action: 'metronomeOn' })
    expect(suggest({ ...loose, metronome: true })).toEqual({ id: 'useQuantize', action: 'quantizeOn' })
  })
})

describe('controller screen', () => {
  const id = Array.from({ length: 16 }, (_, i) => i)

  it('frames messages the way Akai scripts do', () => {
    expect(akaiSysex(0x10, [1, 2, 3])).toEqual([0xf0, 0x47, 0x00, 0x5d, 0x10, 0x00, 0x03, 1, 2, 3, 0xf7])
    expect(screenOwnerMessage(SCREEN_OWNER.daw, id)).toEqual([0xf0, 0x47, 0x00, 0x5d, 0x1c, 0x00, 17, 2, ...id, 0xf7])
    expect(screenOwnerMessage(SCREEN_OWNER.internal, id)[7]).toBe(0)
    expect(screenStatusReply(id)).toEqual([0xf0, 0x47, 0x00, 0x5d, 0x19, 0x00, 17, 2, ...id, 0xf7])
  })

  it('encodes colours as 5-6-5 and keeps text to plain ASCII', () => {
    expect(colorBytes(0xffffff)).toEqual([31, 63, 31])
    expect(colorBytes(0x000000)).toEqual([0, 0, 0])
    expect(colorBytes(0xff0000)).toEqual([31, 0, 0])
    expect(screenText('Acorde · Sí♭')).toBe('Acorde  Si')
    expect(screenText('x'.repeat(40))).toHaveLength(18)
  })

  it('colours a pad with RGB in two 7-bit bytes per channel, the frame Akai MPK Play sends', () => {
    // From Akai's MPK Play web tool (mpk4.wasm, setPadColor): F0 47 00 5D 70 00 0D <pad> <rgb> <rgb> F7.
    // Seen working on a device when sent on the DAW port (MIDIOUT2).
    expect(padColorMessage(0, 0xff8000)).toEqual([0xf0, 0x47, 0x00, 0x5d, 0x70, 0x00, 13, 0, 1, 127, 1, 0, 0, 0, 1, 127, 1, 0, 0, 0, 0xf7])
    expect(padColorMessage(15, 0x000000, 0x0000ff)).toEqual([0xf0, 0x47, 0x00, 0x5d, 0x70, 0x00, 13, 15, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 127, 0xf7])
  })

  it('switches a button light with Note On and Note Off on channel 7, the messages Akai MPK Play sends', () => {
    // From Akai's MPK Play web tool (mpk4.wasm, setButtonLED): on = 96 <button> 7F, off = 86 <button> 00.
    expect(buttonLedMessage(BUTTON_LED.play, true)).toEqual([0x96, 9, 127])
    expect(buttonLedMessage(BUTTON_LED.record, false)).toEqual([0x86, 11, 0])
    expect(BUTTON_LED).toMatchObject({ undo: 6, play: 9, record: 11, tapTempo: 13 })
  })

  it('lights the transport buttons from the app state', () => {
    const idle = { playing: false, recording: false, countingIn: false, canUndo: false }
    expect(transportLeds(idle)).toEqual({ play: false, record: false, undo: false })
    expect(transportLeds({ ...idle, playing: true, recording: true, canUndo: true })).toEqual({ play: true, record: true, undo: true })
    // During the count-in RECORD is left to blink on the beat, so the steady state keeps it off.
    expect(transportLeds({ ...idle, playing: true, recording: true, countingIn: true }).record).toBe(false)
  })

  it('colours each pad by the kind of sound it plays in the selected kit', () => {
    const room = padColorsOf('room', {})
    expect(room).toHaveLength(16)
    const byName = Object.fromEntries(PAD_NAMES.map((name, pad) => [name, room[pad]]))
    expect(byName['Kick']).toBe(PAD_KIND_COLORS.kick)
    expect(byName['Kick 2']).toBe(PAD_KIND_COLORS.kick)
    expect(byName['Snare']).toBe(PAD_KIND_COLORS.snare)
    expect(byName['Closed Hat']).toBe(PAD_KIND_COLORS.hat)
    expect(byName['Crash']).toBe(PAD_KIND_COLORS.cymbal)
    expect(byName['Low Tom']).toBe(byName['High Tom'])
    // Kits that depart from the shared layout say so: Latin has congas and a cowbell where others have toms and a ride.
    expect(padColorsOf('latin', {})[5]).toBe(PAD_KIND_COLORS.perc)
    expect(padColorsOf('latin', {})[10]).toBe(PAD_KIND_COLORS.bell)
    expect(padColorsOf('fx', {})[2]).toBe(PAD_KIND_COLORS.fx)
    // A pad with the player's own sample takes the sample colour, whatever the kit.
    expect(padColorsOf('room', { 3: 'vox.wav' })[3]).toBe(PAD_KIND_COLORS.sample)
  })

  it('names each pad after what it plays in the selected kit', () => {
    expect(padNames(kitById('room'))).toEqual([...PAD_NAMES])
    expect(padNames(kitById('latin'))[5]).toBe('Low Conga')
    expect(padNames(kitById('latin'))[13]).toBe('Cowbell')
    expect(padNames(kitById('fx'))[3]).toBe('Riser')
    expect(padNameOf('fx', 3, {})).toBe('Riser')
    expect(padNameOf('fx', 3, { 3: 'vox.wav' })).toBe('vox.wav')
  })

  it('gives every kit 16 pad kinds and names and every kind a distinct visible colour', () => {
    for (const kit of KITS) {
      expect(padKinds(kit)).toHaveLength(16)
      expect(padNames(kit)).toHaveLength(16)
      expect(new Set(padNames(kit)).size).toBe(16)
    }
    const colors = Object.values(PAD_KIND_COLORS)
    expect(new Set(colors).size).toBe(colors.length)
    expect(colors).not.toContain(PAD_LIGHT_HIT)
    expect(colors).not.toContain(0x000000)
    expect(cssColor(0x00d0ff)).toBe('#00d0ff')
    for (const color of colors) expect(padColorMessage(0, color).slice(1, -1).every((byte) => byte < 0x80)).toBe(true)
  })

  it('draws a row as text then format, every byte below 0x80 between the frame bytes', () => {
    const [text, format] = rowMessages(1, { text: 'Cmaj7', foreground: 0xffffff, background: 0x000000 })
    expect(text).toEqual([0xf0, 0x47, 0x00, 0x5d, 0x10, 0x00, 8, 2, 1, 67, 109, 97, 106, 55, 0, 0xf7])
    expect(format).toEqual([0xf0, 0x47, 0x00, 0x5d, 0x14, 0x00, 9, 2, 1, 1, 31, 63, 31, 0, 0, 0, 0xf7])
    for (const message of rowMessages(0, { text: 'Señal ñandú 123456789', foreground: 0xe2382a, background: 0xb5f23a })) {
      expect(message.slice(1, -1).every((byte) => byte < 0x80)).toBe(true)
    }
  })

  it('shows transport state, what is played and the tempo', () => {
    const base = { recording: false, countingIn: false, playing: false, headline: '', sound: 'Electric Piano', bpm: 96, keyName: 'C', scale: 'Maj' }
    expect(displayRows(base).map((row) => row.text)).toEqual(['COMPAS', 'Electric Piano', '96 BPM  C Maj'])
    expect(displayRows({ ...base, playing: true, headline: 'Am' }).map((row) => row.text)).toEqual(['PLAY', 'Am', '96 BPM  C Maj'])
    expect(displayRows({ ...base, playing: true, recording: true })[0]).toMatchObject({ text: 'REC', background: 0xe2382a })
    expect(displayRows({ ...base, playing: true, recording: true, countingIn: true })[0].text).toBe('COUNT IN')
  })
})

describe('sound library', () => {
  it('has unique ids, 16 pads per kit and at least one sound in every picker group', () => {
    expect(new Set(INSTRUMENTS.map((instrument) => instrument.id)).size).toBe(INSTRUMENTS.length)
    expect(new Set(KITS.map((kit) => kit.id)).size).toBe(KITS.length)
    for (const kit of KITS) expect(kit.pads, kit.id).toHaveLength(16)
    for (const category of CATEGORIES) expect(INSTRUMENTS.some((instrument) => instrument.category === category), category).toBe(true)
    // The library only grows: a floor (not an exact count) catches an accidental removal without failing when a sound is added.
    expect(INSTRUMENTS.length).toBeGreaterThanOrEqual(51)
    expect(KITS.length).toBeGreaterThanOrEqual(16)
    for (const instrument of INSTRUMENTS) expect(recommendedKnobs(instrument.id), instrument.id).toHaveLength(recommendedKnobs(INSTRUMENTS[0].id).length)
  })

  it('gives every sound its own recommended brightness, resonance, attack, tail, reverb and delay', () => {
    for (const instrument of INSTRUMENTS) {
      const knobs = recommendedKnobs(instrument.id)
      expect(knobs, instrument.id).toHaveLength(6)
      for (const value of knobs) expect(value >= 0 && value <= 1, instrument.id).toBe(true)
    }
    // Basses stay dry and centred; pads and choirs sit in a room.
    expect(recommendedKnobs('subbass')[4]).toBeLessThan(0.05)
    expect(recommendedKnobs('pad')[4]).toBeGreaterThan(0.4)
    expect(recommendedKnobs('choiraah')[4]).toBeGreaterThan(recommendedKnobs('fingerbass')[4])
    // An unknown id falls back to the first instrument, as instrumentById does.
    expect(recommendedKnobs('missing')).toEqual(recommendedKnobs(INSTRUMENTS[0].id))
  })

  it('gives every kit its own reverb and keeps kit effects in a playable range', () => {
    for (const id of ['house', 'crushed', 'industrial', 'brush', 'cinematic', 'chip', 'glitch']) expect(KITS.map((kit) => kit.id), id).toContain(id)
    for (const kit of KITS) {
      expect(kit.reverb >= 0 && kit.reverb <= 1, kit.id).toBe(true)
      if (kit.drive !== undefined) expect(kit.drive > 0 && kit.drive <= 1, kit.id).toBe(true)
      if (kit.crush !== undefined) expect(Number.isInteger(kit.crush) && kit.crush >= 2 && kit.crush <= 8, kit.id).toBe(true)
      if (kit.lowpass !== undefined) expect(kit.lowpass >= 500 && kit.lowpass <= 20000, kit.id).toBe(true)
      expect(padNames(kit), kit.id).toHaveLength(16)
      expect(padKinds(kit), kit.id).toHaveLength(16)
    }
    for (const key of ['drive', 'crush', 'lowpass'] as const) expect(KITS.some((kit) => kit[key] !== undefined), key).toBe(true)
  })

  it('has patches built on the tremolo, phaser, auto-wah and bitcrusher effects, each in a playable range', () => {
    const ids = INSTRUMENTS.map((instrument) => instrument.id)
    for (const id of ['tremoloep', 'rockorgan', 'lofikeys', 'harpsichord', 'fatbass', 'reesebass', 'polysynth', 'wahsynth', 'chiplead', 'phaserpad', 'sweeppad', 'glasspad', 'wahguitar']) {
      expect(ids, id).toContain(id)
    }
    const using = (key: 'tremolo' | 'phaser' | 'wah' | 'crush') => INSTRUMENTS.filter((instrument) => instrument[key] !== undefined)
    for (const key of ['tremolo', 'phaser', 'wah', 'crush'] as const) expect(using(key).length, key).toBeGreaterThan(0)
    for (const { id, tremolo, phaser, wah, crush } of INSTRUMENTS) {
      for (const lfo of [tremolo, phaser]) {
        if (!lfo) continue
        expect(lfo[0], id).toBeGreaterThan(0)
        expect(lfo[0], id).toBeLessThanOrEqual(12)
        expect(lfo[1], id).toBeGreaterThan(0)
        expect(lfo[1], id).toBeLessThanOrEqual(1)
      }
      if (wah) expect(wah[1] > 0 && wah[1] <= 4, id).toBe(true)
      if (crush !== undefined) expect(Number.isInteger(crush) && crush >= 2 && crush <= 8, id).toBe(true)
    }
  })
})

describe('starter loops', () => {
  it('offers at least 15 styles with unique ids and sounds that exist', () => {
    expect(PRESETS.length).toBeGreaterThanOrEqual(15)
    expect(new Set(PRESETS.map((preset) => preset.id)).size).toBe(PRESETS.length)
    const kits = KITS.map((kit) => kit.id)
    const instruments = INSTRUMENTS.map((instrument) => instrument.id)
    for (const preset of PRESETS) {
      expect(kits, preset.id).toContain(preset.kit)
      for (const sound of preset.sounds) expect(instruments, preset.id).toContain(sound)
      expect(INSTRUMENTS.find((instrument) => instrument.id === preset.sounds[1])?.category, preset.id).toBe('bass')
      expect(preset.bpm).toBeGreaterThanOrEqual(60)
      expect(preset.bpm).toBeLessThanOrEqual(180)
    }
  })

  it('reads chord symbols', () => {
    expect(parseChord('C')).toEqual({ root: 0, intervals: [0, 4, 7] })
    expect(parseChord('F#m7')).toEqual({ root: 6, intervals: [0, 3, 7, 10] })
    expect(parseChord('Bbmaj7')).toEqual({ root: 10, intervals: [0, 4, 7, 11] })
    expect(() => parseChord('Hx')).toThrow()
  })

  it('lays chords out the way each style plays them', () => {
    expect(voice(parseChord('E'), 'power')).toEqual([0, 7, 12])
    expect(voice(parseChord('Dm7'), 'rootless')).toEqual([3, 10, 14])
    expect(voice(parseChord('F'), 'rootless')).toEqual([4, 7, 12])
    expect(voice(parseChord('G7'))).toEqual([0, 4, 7, 10])
    const rock = buildPreset(PRESETS.find((preset) => preset.id === 'rock')!)
    const firstChord = rock.chords.filter((note) => note.start === 0).map((note) => note.note)
    expect(firstChord).toEqual([64, 71, 76])
  })

  it('gives rock and jazz the instruments that define them', () => {
    const by = (id: string) => PRESETS.find((preset) => preset.id === id)!
    expect(by('rock')).toMatchObject({ kit: 'rock', voicing: 'power' })
    expect(by('rock').sounds[0]).toBe('distguitar')
    expect(by('jazz')).toMatchObject({ kit: 'jazz', voicing: 'rootless', bass: 'walk' })
    expect(by('jazz').sounds).toEqual(['piano', 'upright', 'vibes'])
    // No two styles share the same kit, chord sound and bass sound.
    const signatures = PRESETS.map((preset) => `${preset.kit}/${preset.sounds[0]}/${preset.sounds[1]}/${preset.comp}/${preset.bass}`)
    expect(new Set(signatures).size).toBe(PRESETS.length)
  })

  it('builds every style into four playable layers that fit the loop', () => {
    const beats = PRESET_BARS * 4
    for (const preset of PRESETS) {
      for (const pattern of Object.values(preset.drums)) {
        expect([16, 32, 64], `${preset.id} drum pattern length`).toContain(pattern.length)
        expect(pattern, preset.id).toMatch(/^[Xxo.]+$/)
      }
      const built = buildPreset(preset)
      expect(built.drums.length, preset.id).toBeGreaterThan(8)
      expect(built.chords.length, preset.id).toBeGreaterThan(0)
      expect(built.bass.length, preset.id).toBeGreaterThan(0)
      for (const hit of built.drums) {
        expect(hit.note, preset.id).toBeGreaterThanOrEqual(0)
        expect(hit.note, preset.id).toBeLessThan(16)
      }
      for (const layer of [built.chords, built.bass, built.lead]) {
        for (const note of layer) {
          expect(note.start, preset.id).toBeGreaterThanOrEqual(0)
          expect(note.start, preset.id).toBeLessThan(beats)
          expect(note.note, preset.id).toBeGreaterThanOrEqual(36)
          expect(note.note, preset.id).toBeLessThanOrEqual(96)
          expect(note.velocity).toBeGreaterThan(0)
          expect(note.velocity).toBeLessThanOrEqual(1)
        }
      }
      // Bass lines stay in the octave a player reaches on the keys; chords stay around middle C.
      expect(Math.max(...built.bass.map((note) => note.note)), preset.id).toBeLessThanOrEqual(84)
      expect(Math.min(...built.chords.map((note) => note.note)), preset.id).toBeGreaterThanOrEqual(48)
    }
  })

  it('swings only the offbeats and keeps straight styles on the grid', () => {
    const jazz = buildPreset(PRESETS.find((preset) => preset.id === 'jazz')!)
    const walking = jazz.bass.map((note) => note.start)
    expect(walking.slice(0, 4)).toEqual([0, 1, 2, 3])
    const comp = [...new Set(jazz.chords.map((note) => +note.start.toFixed(3)))]
    expect(comp.slice(0, 2)).toEqual([0, 1.67])
    const pop = buildPreset(PRESETS.find((preset) => preset.id === 'pop')!)
    expect(pop.drums.every((hit) => Number.isInteger(hit.start * 4))).toBe(true)
  })
})

describe('update', () => {
  // Shape of GET /repos/nikolmedo/CompasApp/releases/latest, trimmed to the fields the check reads.
  const asset = (name: string) => ({ name, browser_download_url: `https://github.com/nikolmedo/CompasApp/releases/download/v0.2.0/${name}` })
  const release = {
    tag_name: 'v0.2.0',
    html_url: 'https://github.com/nikolmedo/CompasApp/releases/tag/v0.2.0',
    draft: false,
    prerelease: false,
    assets: [asset('Compas-Setup-0.2.0.exe'), asset('Compas-0.2.0-mac-arm64.dmg'), asset('Compas-0.2.0-mac-x64.dmg')],
  }

  it('compares versions numerically, with a pre-release before its release', () => {
    expect(compareVersions('0.10.0', '0.9.1')).toBeGreaterThan(0)
    expect(compareVersions('v1.2.0', '1.2.0')).toBe(0)
    expect(compareVersions('1.2.0-rc.1', '1.2.0')).toBeLessThan(0)
    expect(compareVersions('0.1.0', '0.2.0')).toBeLessThan(0)
  })

  it('picks the installer for the running platform and architecture', () => {
    expect(installerFor(release.assets, 'win32', 'x64')).toBe(release.assets[0].browser_download_url)
    expect(installerFor(release.assets, 'win32', 'arm64')).toBe(release.assets[0].browser_download_url)
    expect(installerFor(release.assets, 'darwin', 'arm64')).toBe(release.assets[1].browser_download_url)
    expect(installerFor(release.assets, 'darwin', 'x64')).toBe(release.assets[2].browser_download_url)
    expect(installerFor(release.assets, 'linux', 'x64')).toBeUndefined()
  })

  it('reports a newer release with its page and installer', () => {
    expect(checkRelease(release, '0.1.0', 'win32', 'x64')).toEqual({
      kind: 'available',
      version: '0.2.0',
      pageUrl: release.html_url,
      downloadUrl: release.assets[0].browser_download_url,
    })
  })

  it('stays quiet when the app is current or ahead', () => {
    expect(checkRelease(release, '0.2.0', 'win32', 'x64')).toEqual({ kind: 'current' })
    expect(checkRelease(release, '0.3.0', 'darwin', 'arm64')).toEqual({ kind: 'current' })
  })

  it('waits until the installer for this platform is attached', () => {
    // The release workflow uploads installers minutes after the release is published.
    const bare = { ...release, assets: [asset('Compas-Setup-0.2.0.exe')] }
    expect(checkRelease(bare, '0.1.0', 'darwin', 'arm64')).toEqual({ kind: 'current' })
  })

  it('ignores drafts, pre-releases and links outside the project', () => {
    expect(checkRelease({ ...release, draft: true }, '0.1.0', 'win32', 'x64')).toEqual({ kind: 'current' })
    expect(checkRelease({ ...release, prerelease: true }, '0.1.0', 'win32', 'x64')).toEqual({ kind: 'current' })
    const foreign = { ...release, html_url: 'https://example.com/x', assets: [{ name: 'Compas-Setup-0.2.0.exe', browser_download_url: 'https://example.com/a.exe' }] }
    expect(checkRelease(foreign, '0.1.0', 'win32', 'x64')).toEqual({ kind: 'current' })
  })

  it('falls back to the releases page when the release page link is missing', () => {
    const result = checkRelease({ ...release, html_url: undefined }, '0.1.0', 'win32', 'x64')
    expect(result).toMatchObject({ kind: 'available', pageUrl: RELEASES_PAGE })
  })

  it('rejects a response that is not a release', () => {
    expect(checkRelease(null, '0.1.0', 'win32', 'x64')).toEqual({ kind: 'invalid' })
    expect(checkRelease({ message: 'Not Found' }, '0.1.0', 'win32', 'x64')).toEqual({ kind: 'invalid' })
  })

  describe('background updater events', () => {
    const page = 'https://github.com/nikolmedo/CompasApp/releases/tag/v0.2.0'
    const downloading = (percent: number): UpdateState => ({ status: 'downloading', version: '0.2.0', percent, pageUrl: page })
    const downloaded: UpdateState = { status: 'downloaded', version: '0.2.0', pageUrl: page }

    it('starts downloading as soon as a newer version is found', () => {
      const checking = nextUpdateState({ status: 'idle' }, { type: 'checking' })
      expect(checking).toEqual({ status: 'checking' })
      expect(nextUpdateState(checking, { type: 'available', version: '0.2.0' })).toEqual(downloading(0))
    })

    it('reports download progress as a whole percent between 0 and 100', () => {
      expect(nextUpdateState(downloading(0), { type: 'progress', percent: 41.6 })).toEqual(downloading(42))
      expect(nextUpdateState(downloading(42), { type: 'progress', percent: 140 })).toEqual(downloading(100))
      expect(nextUpdateState({ status: 'current' }, { type: 'progress', percent: 50 })).toEqual({ status: 'current' })
      // Progress events arrive many times a second; an unchanged percent must not produce a new state.
      const at42 = downloading(42)
      expect(nextUpdateState(at42, { type: 'progress', percent: 42.3 })).toBe(at42)
      expect(nextUpdateState(at42, { type: 'progress', percent: Number.NaN })).toBe(at42)
    })

    it('asks for a restart once the download is complete', () => {
      expect(nextUpdateState(downloading(100), { type: 'downloaded', version: '0.2.0' })).toEqual(downloaded)
    })

    it('says the app is current when nothing newer exists', () => {
      expect(nextUpdateState({ status: 'checking' }, { type: 'not-available' })).toEqual({ status: 'current' })
    })

    it('keeps a finished or running download through a later check', () => {
      expect(nextUpdateState(downloaded, { type: 'checking' })).toEqual(downloaded)
    })

    it('treats a release still waiting for its update files as current', () => {
      // The release workflow publishes the release first and attaches latest.yml minutes later.
      const missing = { type: 'error' as const, message: 'Cannot find latest.yml in the latest release artifacts', code: 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND' }
      expect(nextUpdateState({ status: 'checking' }, missing)).toEqual({ status: 'current' })
      const none = { type: 'error' as const, message: 'No published versions on GitHub', code: 'ERR_UPDATER_NO_PUBLISHED_VERSIONS' }
      expect(nextUpdateState({ status: 'checking' }, none)).toEqual({ status: 'current' })
    })

    it('reports a failed check or download as an error', () => {
      expect(nextUpdateState({ status: 'checking' }, { type: 'error', message: 'net::ERR_INTERNET_DISCONNECTED' })).toEqual({
        status: 'error',
        error: 'net::ERR_INTERNET_DISCONNECTED',
      })
      expect(nextUpdateState(downloading(60), { type: 'error', message: 'sha512 checksum mismatch' })).toEqual({ status: 'error', error: 'sha512 checksum mismatch' })
    })

    it('drops a stalled download when the re-check finds nothing to install', () => {
      // Only the stall watchdog checks during a download; the release may have been pulled meanwhile.
      expect(nextUpdateState(downloading(30), { type: 'not-available' })).toEqual({ status: 'current' })
    })

    it('checks again only when nothing is downloading, or a download has gone quiet', () => {
      expect(needsCheck({ status: 'current' }, 0)).toBe(true)
      expect(needsCheck({ status: 'error', error: 'offline' }, 0)).toBe(true)
      expect(needsCheck(downloaded, DOWNLOAD_STALL_MS * 10)).toBe(false)
      expect(needsCheck(downloading(30), DOWNLOAD_STALL_MS - 1)).toBe(false)
      expect(needsCheck(downloading(30), DOWNLOAD_STALL_MS)).toBe(true)
    })

    it('keeps the downloaded update when installing it fails, so the user can retry', () => {
      expect(nextUpdateState(downloaded, { type: 'error', message: 'installer exited' })).toEqual({ ...downloaded, error: 'installer exited' })
    })
  })

  describe('releasing the device before installing', () => {
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

    it('installs only after the device is released', async () => {
      const order: string[] = []
      let finishRelease = () => {}
      const release = () => new Promise<void>((resolve) => {
        finishRelease = () => {
          order.push('released')
          resolve()
        }
      })
      const done = releaseThenInstall(release, () => order.push('install'), 1000)
      await settle()
      expect(order).toEqual([])
      finishRelease()
      await done
      expect(order).toEqual(['released', 'install'])
    })

    it('still installs when releasing fails', async () => {
      let installs = 0
      await releaseThenInstall(() => Promise.reject(new Error('port busy')), () => installs++, 1000)
      expect(installs).toBe(1)
    })

    it('installs after the time limit when releasing never finishes', async () => {
      let installs = 0
      await releaseThenInstall(() => new Promise(() => {}), () => installs++, 5)
      expect(installs).toBe(1)
    })
  })
})
