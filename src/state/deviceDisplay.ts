import { soundName } from '../audio/sounds'
import { BUTTON_LED, buttonLedMessage, displayRows, PAD_LIGHT_HIT, padColorMessage, transportLeds, rowMessages, SCREEN_OWNER, screenOwnerMessage, screenStatusReply, type DisplayRow } from '../core/display'
import { NOTE_NAMES } from '../core/theory'
import type { OutputLike } from './midiHelper'
import { padColors as colorsFor, padContext, sameContext } from './padLook'
import { armedTrack, useStore, type State } from './store'

/** Identifies this app session to the device, as Akai's scripts do. */
const screenId = Array.from({ length: 16 }, () => Math.floor(Math.random() * 128))
/** How often the screen may be redrawn; playing fast must not flood the port. */
const REFRESH_MS = 60
/** How long a pad stays white after it plays. */
const HIT_MS = 90

let output: Pick<OutputLike, 'send'> | undefined
let sent: (string | undefined)[] = []
let timer: ReturnType<typeof setTimeout> | undefined
let owned = false

const send = (message: number[]) => {
  try {
    output?.send(message)
  } catch {
    // The port went away or SysEx was refused: the app carries on without the device screen.
    output = undefined
  }
}

function rowsFor(state: State): DisplayRow[] {
  return displayRows({
    recording: state.recording,
    countingIn: state.countingIn,
    playing: state.playing,
    headline: state.lcd.label ? `${state.lcd.label} ${state.lcd.big}` : state.lcd.big,
    sound: soundName(armedTrack(state).sound, state.plugins),
    bpm: state.bpm,
    keyName: NOTE_NAMES[state.key],
    scale: state.scale,
    theme: state.screenTheme,
  })
}

function draw() {
  timer = undefined
  const state = useStore.getState()
  if (!output || !state.deviceDisplay) return
  const rows = rowsFor(state)
  const changed = rows.map((row, line) => ({ row, line })).filter(({ row, line }) => sent[line] !== JSON.stringify(row))
  if (changed.length === 0) return
  send(screenOwnerMessage(SCREEN_OWNER.daw, screenId))
  owned = true
  for (const { row, line } of changed) {
    rowMessages(line, row).forEach(send)
    sent[line] = JSON.stringify(row)
  }
}

const schedule = () => (timer ??= setTimeout(draw, REFRESH_MS))

/** Gives the screen back to the controller. */
function release() {
  if (owned) send(screenOwnerMessage(SCREEN_OWNER.internal, screenId))
  owned = false
  sent = []
}

/** Called when the MIDI ports change. `port` is the DAW-port output, or undefined when it is not available. */
export function setDisplayOutput(port: Pick<OutputLike, 'send'> | undefined) {
  if (port === output) return
  output = port
  owned = false
  sent = []
  painted = []
  lit = {}
  schedule()
  paintPads()
  syncButtons()
}

const hitTimers = new Map<number, ReturnType<typeof setTimeout>>()
/** What each pad light was last set to, so a kit change only resends the pads whose colour changed. */
let painted: number[] = []

const padColors = (state: State) => colorsFor(padContext(state))

/** Lights each pad with the colour of the sound it plays. The pads keep these colours until the MPK reloads a preset. */
function paintPads() {
  const state = useStore.getState()
  if (!output || !state.padLights) return
  padColors(state).forEach((color, pad) => {
    if (painted[pad] === color) return
    painted[pad] = color
    if (!hitTimers.has(pad)) send(padColorMessage(pad, color))
  })
}

/** Turns a pad white for a moment; called when the pad sounds, at the time it is heard. */
export function flashPadLight(pad: number) {
  if (!output || !useStore.getState().padLights || pad < 0 || pad >= 16) return
  if (!hitTimers.has(pad)) send(padColorMessage(pad, PAD_LIGHT_HIT))
  clearTimeout(hitTimers.get(pad))
  hitTimers.set(pad, setTimeout(() => {
    hitTimers.delete(pad)
    send(padColorMessage(pad, padColors(useStore.getState())[pad]))
  }, HIT_MS))
}

/** What each transport light was last set to, so a state change only sends the lights that changed. */
let lit: Partial<Record<keyof typeof BUTTON_LED, boolean>> = {}
/** How long a beat blink stays on. */
const BLINK_MS = 100

function setButton(button: keyof typeof BUTTON_LED, on: boolean) {
  if (lit[button] === on) return
  lit[button] = on
  send(buttonLedMessage(BUTTON_LED[button], on))
}

/** PLAY while the transport runs, RECORD while recording, UNDO while there is something to undo. */
function syncButtons() {
  const state = useStore.getState()
  if (!output || !state.padLights) return
  const want = transportLeds(state)
  for (const button of ['play', 'record', 'undo'] as const) setButton(button, want[button])
}

function buttonsOff() {
  for (const button of Object.keys(lit) as (keyof typeof BUTTON_LED)[]) if (lit[button]) setButton(button, false)
}

/** TAP TEMPO blinks on every beat, and RECORD with it during the count-in. `delayMs` is when the beat is heard. */
export function blinkBeat(delayMs: number) {
  if (!output || !useStore.getState().padLights) return
  setTimeout(() => {
    const blinkRecord = useStore.getState().countingIn
    send(buttonLedMessage(BUTTON_LED.tapTempo, true))
    if (blinkRecord) send(buttonLedMessage(BUTTON_LED.record, true))
    setTimeout(() => {
      send(buttonLedMessage(BUTTON_LED.tapTempo, false))
      if (blinkRecord && !lit.record) send(buttonLedMessage(BUTTON_LED.record, false))
    }, BLINK_MS)
  }, delayMs)
}

/** Gives the screen back and switches the button lights off, then stops sending; used when the app lets go of the MPK. */
export function handBackDevice() {
  release()
  buttonsOff()
  for (const timer of hitTimers.values()) clearTimeout(timer)
  hitTimers.clear()
  output = undefined
  painted = []
  lit = {}
}

/** The device asks who owns the screen; without an answer it takes the screen back. */
export function answerScreenQuery() {
  if (output && owned && useStore.getState().deviceDisplay) send(screenStatusReply(screenId))
}

useStore.subscribe((state, previous) => {
  if (state.padLights && !previous.padLights) painted = []
  if (state.padLights !== previous.padLights || !sameContext(padContext(state), padContext(previous))) paintPads()
  if (!state.padLights && previous.padLights) buttonsOff()
  else syncButtons()
  if (state.deviceDisplay !== previous.deviceDisplay) {
    if (state.deviceDisplay) schedule()
    else release()
    return
  }
  schedule()
})

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => {
    release()
    buttonsOff()
  })
}
