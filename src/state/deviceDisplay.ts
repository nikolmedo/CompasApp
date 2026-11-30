import { instrumentById } from '../audio/sounds'
import { displayRows, rowMessages, SCREEN_OWNER, screenOwnerMessage, screenStatusReply, type DisplayRow } from '../core/display'
import { NOTE_NAMES } from '../core/theory'
import { armedTrack, useStore, type State } from './store'

/** Identifies this app session to the device, as Akai's scripts do. */
const screenId = Array.from({ length: 16 }, () => Math.floor(Math.random() * 128))
/** How often the screen may be redrawn; playing fast must not flood the port. */
const REFRESH_MS = 60

let output: MIDIOutput | undefined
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
    headline: state.lcd.big,
    sound: instrumentById(armedTrack(state).sound).name,
    bpm: state.bpm,
    keyName: NOTE_NAMES[state.key],
    scale: state.scale,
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
export function setDisplayOutput(port: MIDIOutput | undefined) {
  if (port === output) return
  output = port
  owned = false
  sent = []
  schedule()
}

/** The device asks who owns the screen; without an answer it takes the screen back. */
export function answerScreenQuery() {
  if (output && owned && useStore.getState().deviceDisplay) send(screenStatusReply(screenId))
}

useStore.subscribe((state, previous) => {
  if (state.deviceDisplay !== previous.deviceDisplay) {
    if (state.deviceDisplay) schedule()
    else release()
    return
  }
  schedule()
})

if (typeof window !== 'undefined') window.addEventListener('beforeunload', release)
