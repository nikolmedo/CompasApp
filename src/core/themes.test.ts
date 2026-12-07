import { describe, expect, it } from 'vitest'
import { displayRows, isScreenTheme, rowMessages, SCREEN_THEME_IDS, SCREEN_THEMES, type DisplayInput } from './display'

const base: DisplayInput = {
  recording: false, countingIn: false, playing: false, headline: 'C4', sound: 'Piano', bpm: 120, keyName: 'C', scale: 'Major',
}
const states: Partial<DisplayInput>[] = [{}, { playing: true }, { recording: true }, { countingIn: true }]

describe('screen themes', () => {
  it('draws the default theme exactly as the app always did', () => {
    const row = (text: string, foreground: number, background: number) => ({ text, foreground, background })
    expect(displayRows(base)).toEqual([row('COMPAS', 0xffffff, 0x34363f), row('C4', 0xffffff, 0), row('120 BPM  C Major', 0xff8a2a, 0)])
    expect(displayRows({ ...base, playing: true })[0]).toEqual(row('PLAY', 0, 0xb5f23a))
    expect(displayRows({ ...base, recording: true })[0]).toEqual(row('REC', 0xffffff, 0xe2382a))
    expect(displayRows({ ...base, countingIn: true })[0]).toEqual(row('COUNT IN', 0, 0xff8a2a))
    expect(displayRows({ ...base, theme: 'default' })).toEqual(displayRows(base))
  })

  it('pins the colour bytes of the default idle row', () => {
    // Row format message: F0 47 00 5D 14 len, font 2, line 0, justify 1, fg 5-6-5, bg 5-6-5, F7.
    expect(rowMessages(0, displayRows(base)[0])[1]).toEqual([0xf0, 0x47, 0x00, 0x5d, 0x14, 0, 9, 2, 0, 1, 31, 63, 31, 6, 13, 8, 0xf7])
  })

  it.each(SCREEN_THEME_IDS)('%s yields valid 5-6-5 bytes, all below 0x80', (theme) => {
    for (const state of states) {
      displayRows({ ...base, ...state, theme }).forEach((row, line) => {
        const [, format] = rowMessages(line, row)
        const colors = format.slice(10, 16)
        expect([colors[0], colors[2], colors[3], colors[5]].every((v) => v <= 31)).toBe(true)
        expect([colors[1], colors[4]].every((v) => v <= 63)).toBe(true)
        expect(format.slice(1, -1).every((byte) => byte < 0x80)).toBe(true)
      })
    }
  })

  it('keeps every row readable: text and background differ in each theme', () => {
    for (const theme of Object.values(SCREEN_THEMES)) {
      for (const colors of Object.values(theme)) expect(colors.foreground).not.toBe(colors.background)
    }
  })

  it('knows its own ids and nothing else', () => {
    SCREEN_THEME_IDS.forEach((id) => expect(isScreenTheme(id)).toBe(true))
    for (const bad of ['', 'neon', 'toString', '__proto__', 3, null, undefined]) expect(isScreenTheme(bad)).toBe(false)
    expect(SCREEN_THEME_IDS[0]).toBe('default')
  })
})
