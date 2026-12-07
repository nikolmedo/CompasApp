import { describe, expect, it } from 'vitest'
import midiHost from './midiHost.cjs'
import { padColorMessage, screenOwnerMessage, screenStatusReply, SCREEN_OWNER } from '../src/core/display'

const { helperEvent, isAllowedMessage, sendCommand } = midiHost

const DAW = 'out:MIDIOUT2 (MPK mini IV)#0'
const open = new Set([DAW, 'out:MPK mini IV#0'])

describe('isAllowedMessage', () => {
  it('lets through what the app sends: clock, transport, button lights, screen and pad lights', () => {
    expect(isAllowedMessage([0xf8])).toBe(true)
    expect(isAllowedMessage([0xfa])).toBe(true)
    expect(isAllowedMessage([0xfc])).toBe(true)
    expect(isAllowedMessage([0x96, 9, 0x7f])).toBe(true)
    expect(isAllowedMessage([0x86, 9, 0])).toBe(true)
    expect(isAllowedMessage(padColorMessage(3, 0xff8800))).toBe(true)
    const id = Array.from({ length: 16 }, (_, i) => i)
    expect(isAllowedMessage(screenOwnerMessage(SCREEN_OWNER.daw, id))).toBe(true)
    expect(isAllowedMessage(screenStatusReply(id))).toBe(true)
  })

  it('refuses SysEx outside the Akai ids the app uses', () => {
    // 0x01 and the universal non-realtime frame are not ours to send: other ids change settings or enter firmware mode.
    expect(isAllowedMessage([0xf0, 0x47, 0x00, 0x5d, 0x01, 0x00, 0x01, 0x00, 0xf7])).toBe(false)
    expect(isAllowedMessage([0xf0, 0x7e, 0x7f, 0x06, 0x01, 0x00, 0x00, 0xf7])).toBe(false)
    expect(isAllowedMessage([0xf0, 0x47, 0x00, 0x5d, 0x70, 0x00, 0x01])).toBe(false)
    expect(isAllowedMessage([0xf0, 0x47, 0x00, 0x5d, 0x70, 0x00, 0x81, 0x00, 0xf7])).toBe(false)
  })

  it('refuses broken short messages and anything that is not bytes', () => {
    expect(isAllowedMessage([0x90, 60])).toBe(false)
    expect(isAllowedMessage([0x90, 60, 200])).toBe(false)
    expect(isAllowedMessage([60, 100])).toBe(false)
    expect(isAllowedMessage([0xf8, 0xf8])).toBe(false)
    expect(isAllowedMessage([0x90, 60.5, 1])).toBe(false)
    expect(isAllowedMessage([])).toBe(false)
    expect(isAllowedMessage('90 3c 7f')).toBe(false)
  })
})

describe('identity request', () => {
  const request = [0xf0, 0x7e, 0x7f, 0x06, 0x01, 0xf7]

  it('allows exactly the universal identity request to every device', () => {
    expect(isAllowedMessage(request)).toBe(true)
    expect(sendCommand(open, DAW, request, 0)).toBe(`send ${DAW} 0 f07e7f0601f7`)
  })

  it('refuses every variation of it and the rest of the universal family', () => {
    expect(isAllowedMessage([0xf0, 0x7e, 0x00, 0x06, 0x01, 0xf7])).toBe(false)
    expect(isAllowedMessage([0xf0, 0x7e, 0x7f, 0x06, 0x02, 0xf7])).toBe(false)
    expect(isAllowedMessage([0xf0, 0x7e, 0x7f, 0x06, 0x00, 0xf7])).toBe(false)
    expect(isAllowedMessage([0xf0, 0x7e, 0x7f, 0x07, 0x01, 0xf7])).toBe(false)
    expect(isAllowedMessage([0xf0, 0x7f, 0x7f, 0x06, 0x01, 0xf7])).toBe(false)
    expect(isAllowedMessage([0xf0, 0x7e, 0x7f, 0x06, 0x01, 0x00, 0xf7])).toBe(false)
    expect(isAllowedMessage([0xf0, 0x7e, 0x7f, 0x06, 0x01])).toBe(false)
    expect(isAllowedMessage([0xf0, 0x7e, 0x7f, 0x06, 0x01, 0xf7, 0xf7])).toBe(false)
    expect(isAllowedMessage([0xf0, 0x7e, 0x7f, 0x09, 0x01, 0xf7])).toBe(false)
  })
})

describe('identity request guard probes', () => {
  const request = [0xf0, 0x7e, 0x7f, 0x06, 0x01, 0xf7]

  it('still needs an open port and a numeric delay', () => {
    expect(sendCommand(open, 'out:Other#0', request, 0)).toBeNull()
    expect(sendCommand(open, DAW, request, Number.NaN)).toBeNull()
  })

  it('refuses other universal messages and malformed look-alikes', () => {
    expect(isAllowedMessage([0xf0, 0x7e, 0x7f, 0x09, 0x01, 0xf7])).toBe(false)
    expect(isAllowedMessage([0xf0, 0x7f, 0x7f, 0x04, 0x01, 0x7f, 0x7f, 0xf7])).toBe(false)
    expect(isAllowedMessage([0xf0, 0x7e, 0x7f, 0x06, 0x01, 0xf0, 0xf7])).toBe(false)
    expect(isAllowedMessage(['240', 126, 127, 6, 1, 247])).toBe(false)
    expect(isAllowedMessage([0xf0, 0x7e, 0x7f, 0x06, 0x01, 0xf7, 0x00])).toBe(false)
  })
})

describe('sendCommand', () => {
  it('writes the helper line for an open output, the delay rounded and clamped', () => {
    expect(sendCommand(open, DAW, [0x96, 9, 0x7f], 12.4)).toBe(`send ${DAW} 12 96097f`)
    expect(sendCommand(open, DAW, [0xf8], -5)).toBe(`send ${DAW} 0 f8`)
    expect(sendCommand(open, DAW, [0xf8], 99999)).toBe(`send ${DAW} 2000 f8`)
  })

  it('refuses ports the helper did not report open, line breaks, bad delays and refused messages', () => {
    expect(sendCommand(open, 'out:Other#0', [0xf8], 0)).toBeNull()
    expect(sendCommand(new Set(['a\nquit']), 'a\nquit', [0xf8], 0)).toBeNull()
    expect(sendCommand(open, DAW, [0xf8], Number.NaN)).toBeNull()
    expect(sendCommand(open, DAW, [0xf8], '5')).toBeNull()
    expect(sendCommand(open, DAW, [0xf0, 0x7e, 0x7f, 0x06, 0x01, 0x00, 0x00, 0xf7], 0)).toBeNull()
  })
})

describe('helperEvent', () => {
  it('keeps the known fields of a port list', () => {
    const event = helperEvent({
      type: 'ports',
      inputs: [{ id: 'in:MPK mini IV#0', name: 'MPK mini IV', open: true, extra: 1 }, { id: 3 }],
      outputs: [{ id: DAW, name: 'MIDIOUT2 (MPK mini IV)', open: false }],
    })
    expect(event).toEqual({
      type: 'ports',
      inputs: [{ id: 'in:MPK mini IV#0', name: 'MPK mini IV', open: true }],
      outputs: [{ id: DAW, name: 'MIDIOUT2 (MPK mini IV)', open: false }],
    })
  })

  it('turns a message into bytes, a pad bank report captured on the device among them', () => {
    expect(helperEvent({ type: 'midi', port: 'in:MPK mini IV#0', data: '993c64' })).toEqual({ type: 'midi', port: 'in:MPK mini IV#0', data: [0x99, 0x3c, 0x64] })
    expect(helperEvent({ type: 'midi', port: 'in:MIDIIN2 (MPK mini IV)#0', data: 'f047005d3a000101f7' })?.data).toEqual([0xf0, 0x47, 0x00, 0x5d, 0x3a, 0x00, 0x01, 0x01, 0xf7])
  })

  it('drops what it does not know', () => {
    expect(helperEvent({ type: 'midi', port: 'x', data: '9g' })).toBeNull()
    expect(helperEvent({ type: 'midi', port: 'x', data: '993' })).toBeNull()
    expect(helperEvent({ type: 'other' })).toBeNull()
    expect(helperEvent(null)).toBeNull()
  })
})
