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

/**
 * Sets one pad's light (0-15). Read from Akai's MPK Play web tool; works on a device through the DAW port.
 * Each channel is 0-255, sent as two 7-bit bytes. A pad takes two colours; the tool sends the same one twice.
 */
export function padColorMessage(pad: number, rgb: number, second = rgb): number[] {
  const bytes = (color: number) => [16, 8, 0].flatMap((shift) => [((color >> shift) & 0xff) >> 7, (color >> shift) & 0x7f])
  return akaiSysex(PAD_COLOR, [pad & 0x0f, ...bytes(rgb), ...bytes(second)])
}
const PAD_COLOR = 0x70

/**
 * One colour per kind of drum sound, shared by the on-screen pads and the MPK's pad lights.
 * Full-strength channels, because the pad LEDs wash out mixed, pale colours.
 */
export const PAD_KIND_COLORS = {
  kick: 0xff0000,
  snare: 0xff6000,
  clap: 0xff00c0,
  hat: 0xffd000,
  cymbal: 0x00d0ff,
  tom: 0x0030ff,
  perc: 0x00ff40,
  bell: 0x9000ff,
  fx: 0xb0ff00,
  /** A pad playing the player's own audio file. */
  sample: 0x909090,
} as const
export type PadKind = Exclude<keyof typeof PAD_KIND_COLORS, 'sample'>

/** Chord pad mode: home green, away yellow, tension red, the way a traffic light reads. */
export const CHORD_ROLE_COLORS = { tonic: 0x00ff40, subdominant: 0xffd000, dominant: 0xff0000 } as const

/** The Groove view's three synth tracks, on screen and on the pads. */
export const GROOVE_SYNTH_COLORS = [0x00d0ff, 0x9000ff, 0xb0ff00] as const

/** An empty step in step edit. */
export const PAD_LIGHT_OFF = 0x000000

/** A pad turns white for a moment when it plays. */
export const PAD_LIGHT_HIT = 0xffffff

export const cssColor = (rgb: number) => `#${rgb.toString(16).padStart(6, '0')}`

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
  /** Colours of the rows; `default` when missing. */
  theme?: ScreenThemeId
}

/** Colours (0xRRGGBB) of one row: text on background. */
export interface RowColors {
  foreground: number
  background: number
}

/** The colours of everything the app draws on the MPK screen. */
export interface ScreenTheme {
  countIn: RowColors
  recording: RowColors
  playing: RowColors
  idle: RowColors
  /** The row with the note, chord or sound name. */
  body: RowColors
  /** The row with tempo and key. */
  info: RowColors
}

const WHITE = 0xffffff
const BLACK = 0x000000

const rowColors = (foreground: number, background: number): RowColors => ({ foreground, background })

/** Original palettes. `default` is what the app always drew and must not change: a save without a theme gets it. */
export const SCREEN_THEMES = {
  default: {
    countIn: rowColors(BLACK, 0xff8a2a),
    recording: rowColors(WHITE, 0xe2382a),
    playing: rowColors(BLACK, 0xb5f23a),
    idle: rowColors(WHITE, 0x34363f),
    body: rowColors(WHITE, BLACK),
    info: rowColors(0xff8a2a, BLACK),
  },
  amber: {
    countIn: rowColors(BLACK, 0xffd27a),
    recording: rowColors(BLACK, 0xff9d00),
    playing: rowColors(BLACK, 0xffc233),
    idle: rowColors(0xffb000, 0x241800),
    body: rowColors(0xffb000, BLACK),
    info: rowColors(0xb87800, BLACK),
  },
  lcd: {
    countIn: rowColors(0x1f2a0e, 0xc5d17a),
    recording: rowColors(0xc5d17a, 0x1f2a0e),
    playing: rowColors(0x1f2a0e, 0x9fb04a),
    idle: rowColors(0x1f2a0e, 0x8a9b3e),
    body: rowColors(0x1f2a0e, 0xa6b84f),
    info: rowColors(0x2f3d14, 0x8a9b3e),
  },
  paper: {
    countIn: rowColors(WHITE, 0xd9702a),
    recording: rowColors(WHITE, 0xc0392b),
    playing: rowColors(WHITE, 0x2f8f5b),
    idle: rowColors(0x2b2b2b, 0xd8d2c4),
    body: rowColors(0x1a1a1a, 0xf1ede2),
    info: rowColors(0x5a5547, 0xf1ede2),
  },
  phosphor: {
    countIn: rowColors(BLACK, 0x7dffa0),
    recording: rowColors(BLACK, 0x33ff66),
    playing: rowColors(BLACK, 0x1fcc50),
    idle: rowColors(0x33ff66, 0x062010),
    body: rowColors(0x33ff66, BLACK),
    info: rowColors(0x1fa044, BLACK),
  },
  ice: {
    countIn: rowColors(BLACK, 0xf2f8ff),
    recording: rowColors(WHITE, 0x2a6fe2),
    playing: rowColors(BLACK, 0x7fd8ff),
    idle: rowColors(0xe6f4ff, 0x10243d),
    body: rowColors(0xe6f4ff, 0x081624),
    info: rowColors(0x6fb8f0, 0x081624),
  },
} as const satisfies Record<string, ScreenTheme>

export type ScreenThemeId = keyof typeof SCREEN_THEMES
export const SCREEN_THEME_IDS = Object.keys(SCREEN_THEMES) as ScreenThemeId[]
export const isScreenTheme = (value: unknown): value is ScreenThemeId => typeof value === 'string' && Object.hasOwn(SCREEN_THEMES, value)

/** The three rows the app shows on the controller: transport state, what is being played, tempo and key. */
export function displayRows(input: DisplayInput): DisplayRow[] {
  const theme: ScreenTheme = SCREEN_THEMES[input.theme ?? 'default']
  const header: DisplayRow = input.countingIn
    ? { text: 'COUNT IN', ...theme.countIn }
    : input.recording
      ? { text: 'REC', ...theme.recording }
      : input.playing
        ? { text: 'PLAY', ...theme.playing }
        : { text: 'COMPAS', ...theme.idle }
  return [
    header,
    { text: input.headline || input.sound, ...theme.body },
    { text: `${input.bpm} BPM  ${input.keyName} ${input.scale}`, ...theme.info },
  ]
}

/**
 * Button lights, by the button ids of Akai's MPK Play web tool (its `Button` enum). That tool switches a light
 * with Note On on channel 7 (velocity 127) and Note Off; seen working on a device through the DAW port.
 */
export const BUTTON_LED = { undo: 6, play: 9, record: 11, tapTempo: 13 } as const
const BUTTON_LED_CHANNEL = 6

export const buttonLedMessage = (button: number, on: boolean): number[] =>
  on ? [0x90 | BUTTON_LED_CHANNEL, button, 127] : [0x80 | BUTTON_LED_CHANNEL, button, 0]

export interface TransportInput {
  playing: boolean
  recording: boolean
  countingIn: boolean
  canUndo: boolean
}

/** Which transport lights stay on. TAP TEMPO, and RECORD during the count-in, blink on the beat instead. */
export function transportLeds(input: TransportInput): Record<'play' | 'record' | 'undo', boolean> {
  return { play: input.playing, record: input.recording && !input.countingIn, undo: input.canUndo }
}
