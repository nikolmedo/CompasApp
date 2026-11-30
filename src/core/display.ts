/**
 * Messages that put text on the MPK mini IV's own screen. The format is the one
 * Akai's control scripts use on the DAW port: F0 47 00 5D, message id, two-byte
 * payload length, payload, F7.
 */
const HEADER = [0xf0, 0x47, 0x00, 0x5d]
export const DISPLAY = { setString: 0x10, setRowFormat: 0x14, screenStatus: 0x19, setScreenOwner: 0x1c } as const
export const SCREEN_OWNER = { internal: 0, daw: 2 } as const
const FONT_NORMAL_24 = 2
const JUSTIFY_CENTER = 1
/** Longest text sent for one row; the screen is small and every byte must stay below 0x80. */
export const MAX_ROW_TEXT = 18

export function akaiSysex(id: number, payload: number[]): number[] {
  return [...HEADER, id, (payload.length >> 7) & 0x7f, payload.length & 0x7f, ...payload, 0xf7]
}

/** The screen takes 5-6-5 colour: red and blue in 0-31, green in 0-63. */
export function colorBytes(rgb: number): number[] {
  const channel = (shift: number, max: number) => Math.round((((rgb >> shift) & 0xff) / 255) * max)
  return [channel(16, 0x1f), channel(8, 0x3f), channel(0, 0x1f)]
}

/** Plain ASCII for the screen: accents are folded to their base letter, anything else unsupported is dropped. */
export function screenText(text: string): string {
  const folded = text.normalize('NFD').replace(/[̀-ͯ]/g, '')
  return [...folded].filter((char) => char >= ' ' && char <= '~').join('').slice(0, MAX_ROW_TEXT)
}

export interface DisplayRow {
  text: string
  /** 0xRRGGBB. */
  foreground: number
  background: number
}

/** The two messages that draw one row (0-based): its text, then its colours and alignment. */
export function rowMessages(line: number, row: DisplayRow): number[][] {
  const text = [...screenText(row.text)].map((char) => char.charCodeAt(0))
  return [
    akaiSysex(DISPLAY.setString, [FONT_NORMAL_24, line, ...text, 0]),
    akaiSysex(DISPLAY.setRowFormat, [FONT_NORMAL_24, line, JUSTIFY_CENTER, ...colorBytes(row.foreground), ...colorBytes(row.background)]),
  ]
}

/** Claims the screen for the app, or hands it back to the device. `screenId` is 16 bytes that identify this session. */
export const screenOwnerMessage = (owner: number, screenId: number[]) => akaiSysex(DISPLAY.setScreenOwner, [owner, ...screenId])

/** Answer to the device asking who owns the screen. */
export const screenStatusReply = (screenId: number[]) => akaiSysex(DISPLAY.screenStatus, [SCREEN_OWNER.daw, ...screenId])

export interface DisplayInput {
  recording: boolean
  countingIn: boolean
  playing: boolean
  /** What the app's own display is showing: a note, chord, pad or sound name. */
  headline: string
  /** Shown when there is no headline yet. */
  sound: string
  bpm: number
  keyName: string
  scale: string
}

const WHITE = 0xffffff
const BLACK = 0x000000

/** The three rows the app shows on the controller: transport state, what is being played, tempo and key. */
export function displayRows(input: DisplayInput): DisplayRow[] {
  const header: DisplayRow = input.countingIn
    ? { text: 'COUNT IN', foreground: BLACK, background: 0xff8a2a }
    : input.recording
      ? { text: 'REC', foreground: WHITE, background: 0xe2382a }
      : input.playing
        ? { text: 'PLAY', foreground: BLACK, background: 0xb5f23a }
        : { text: 'COMPAS', foreground: WHITE, background: 0x34363f }
  return [
    header,
    { text: input.headline || input.sound, foreground: WHITE, background: BLACK },
    { text: `${input.bpm} BPM  ${input.keyName} ${input.scale}`, foreground: 0xff8a2a, background: BLACK },
  ]
}
