import { describe, expect, it, vi } from 'vitest'
import { helperAccess, type HelperEvent, type MidiBridge } from './midiHelper'

function fakeBridge(connects = true) {
  let listener: ((event: HelperEvent) => void) | undefined
  const sent: [string, number[], number][] = []
  const bridge: MidiBridge = {
    available: async () => true,
    connect: async () => connects,
    release: vi.fn(async () => undefined),
    send: (port, data, delay) => void sent.push([port, data, delay]),
    onEvent: (fn) => {
      listener = fn
      return () => (listener = undefined)
    },
  }
  return { bridge, sent, emit: (event: HelperEvent) => listener?.(event), listening: () => listener !== undefined }
}

const MPK = { id: 'in:MPK mini IV#0', name: 'MPK mini IV', open: true }
const CONTROL = { id: 'in:MIDIIN2 (MPK mini IV)#0', name: 'MIDIIN2 (MPK mini IV)', open: true }
const DAW = { id: 'out:MIDIOUT2 (MPK mini IV)#0', name: 'MIDIOUT2 (MPK mini IV)', open: true }

describe('helperAccess', () => {
  it('lists the reported ports and tells the performer when they change', async () => {
    const { bridge, emit } = fakeBridge()
    const access = await helperAccess(bridge)
    const changed = vi.fn()
    access.onstatechange = changed
    emit({ type: 'ports', inputs: [MPK, CONTROL], outputs: [DAW, { id: 'out:Busy#0', name: 'Busy', open: false }] })
    expect([...access.inputs.keys()]).toEqual([MPK.id, CONTROL.id])
    expect([...access.outputs.keys()]).toEqual([DAW.id])
    expect(access.sysexEnabled).toBe(true)
    expect(changed).toHaveBeenCalledTimes(1)
    // Unplugged: every port goes, so the performer releases what the device held.
    emit({ type: 'ports', inputs: [], outputs: [] })
    expect(access.inputs.size + access.outputs.size).toBe(0)
    expect(changed).toHaveBeenCalledTimes(2)
  })

  it('hands each message to its input, keeping the handler while the port stays listed', async () => {
    const { bridge, emit } = fakeBridge()
    const access = await helperAccess(bridge)
    emit({ type: 'ports', inputs: [MPK], outputs: [] })
    const got: number[][] = []
    access.inputs.get(MPK.id)!.onmidimessage = (message) => void got.push([...message.data!])
    emit({ type: 'ports', inputs: [MPK, CONTROL], outputs: [] })
    emit({ type: 'midi', port: MPK.id, data: [0x99, 0x24, 0x64] })
    emit({ type: 'midi', port: 'in:Gone#0', data: [0x90, 1, 1] })
    expect(got).toEqual([[0x99, 0x24, 0x64]])
  })

  it('reports a port another program holds as busy until the helper opens it', async () => {
    const { bridge, emit } = fakeBridge()
    const access = await helperAccess(bridge)
    emit({ type: 'ports', inputs: [{ ...MPK, open: false }], outputs: [] })
    await expect(access.inputs.get(MPK.id)!.open()).rejects.toThrow()
    emit({ type: 'ports', inputs: [MPK], outputs: [] })
    expect(access.inputs.get(MPK.id)!.connection).toBe('open')
    await expect(access.inputs.get(MPK.id)!.open()).resolves.toBeUndefined()
  })

  it('sends a timestamped message as a delay from now, never negative', async () => {
    const { bridge, emit, sent } = fakeBridge()
    let clock = 1000
    const access = await helperAccess(bridge, () => clock)
    emit({ type: 'ports', inputs: [], outputs: [DAW] })
    const out = access.outputs.get(DAW.id)!
    out.send([0xf8], 1040)
    out.send([0x96, 9, 0x7f])
    clock = 2000
    out.send([0xf8], 1990)
    expect(sent).toEqual([
      [DAW.id, [0xf8], 40],
      [DAW.id, [0x96, 9, 0x7f], 0],
      [DAW.id, [0xf8], 0],
    ])
  })

  it('gives the ports back and stops listening on release', async () => {
    const { bridge, emit, listening } = fakeBridge()
    const access = await helperAccess(bridge)
    emit({ type: 'ports', inputs: [MPK], outputs: [DAW] })
    await access.release!()
    expect(bridge.release).toHaveBeenCalled()
    expect(listening()).toBe(false)
    expect(access.inputs.size + access.outputs.size).toBe(0)
  })

  it('fails when the helper does not start', async () => {
    const { bridge, listening } = fakeBridge(false)
    await expect(helperAccess(bridge)).rejects.toThrow()
    expect(listening()).toBe(false)
  })
})
