/**
 * MIDI ports through the app's own helper process (compas-midi-host, Windows), shaped like the part of Web MIDI the
 * performer uses. Chromium's Web MIDI on Windows freezes the page when a device is unplugged; a page that never asks
 * for Web MIDI there cannot be frozen by it. See odd/tasks/midi-helper.md.
 */

export interface HelperPort {
  id: string
  name: string
  open: boolean
}

export type HelperEvent =
  | { type: 'ports'; inputs: HelperPort[]; outputs: HelperPort[] }
  | { type: 'midi'; port: string; data: number[] }

/** Exposed by electron/preload.cjs as `window.compas.midi`. */
export interface MidiBridge {
  available(): Promise<boolean>
  connect(): Promise<boolean>
  release(): Promise<void>
  send(port: string, data: number[], delayMs: number): void
  onEvent(listener: (event: HelperEvent) => void): () => void
}

export interface InputLike {
  readonly type: 'input'
  readonly id: string
  readonly name: string | null
  readonly state: 'connected' | 'disconnected'
  readonly connection: 'open' | 'closed' | 'pending'
  onmidimessage: ((message: { data: Uint8Array | null }) => void) | null
  open(): Promise<unknown>
  close(): Promise<unknown>
}

export interface OutputLike {
  readonly type: 'output'
  readonly id: string
  readonly name: string | null
  readonly state: 'connected' | 'disconnected'
  send(data: number[], timestamp?: number): void
  close(): Promise<unknown>
}

export type PortLike = InputLike | OutputLike

/** The part of `MIDIAccess` the performer uses; `release` gives every port back where closing them one by one does not. */
export interface AccessLike {
  readonly inputs: ReadonlyMap<string, InputLike>
  readonly outputs: ReadonlyMap<string, OutputLike>
  readonly sysexEnabled: boolean
  onstatechange: (() => void) | null
  release?(): Promise<void>
}

/** Web MIDI's own access, seen through the same shape. */
export const webAccess = (access: MIDIAccess) => access as unknown as AccessLike

/** The helper's ports as an `AccessLike`. `now` is the clock MIDI timestamps are measured on (`performance.now`). */
export async function helperAccess(bridge: MidiBridge, now: () => number = () => performance.now()): Promise<AccessLike> {
  const inputs = new Map<string, InputLike>()
  const outputs = new Map<string, OutputLike>()

  type Input = { -readonly [K in keyof InputLike]: InputLike[K] }
  const input = (port: HelperPort): Input => {
    const made: Input = {
      type: 'input',
      id: port.id,
      name: port.name,
      state: 'connected',
      connection: 'closed',
      onmidimessage: null,
      // The helper opens every port itself, and tries again while another program holds one.
      open: () => (made.connection === 'open' ? Promise.resolve() : Promise.reject(new Error('busy'))),
      close: () => Promise.resolve(),
    }
    return made
  }
  const output = (port: HelperPort): OutputLike => ({
    type: 'output',
    id: port.id,
    name: port.name,
    state: 'connected',
    send: (data, timestamp) => bridge.send(port.id, [...data], timestamp === undefined ? 0 : Math.max(0, timestamp - now())),
    close: () => Promise.resolve(),
  })

  const access: AccessLike = {
    inputs,
    outputs,
    sysexEnabled: true,
    onstatechange: null,
    release: async () => {
      unsubscribe()
      inputs.clear()
      outputs.clear()
      await bridge.release()
    },
  }

  const unsubscribe = bridge.onEvent((event) => {
    if (event.type === 'midi') {
      inputs.get(event.port)?.onmidimessage?.({ data: Uint8Array.from(event.data) })
      return
    }
    if (event.type !== 'ports') return
    // A port keeps its object, and the handler on it, while it is listed: messages between this report and the
    // performer's next look at the ports still arrive.
    const nextInputs = event.inputs.map((port) => {
      const made = (inputs.get(port.id) as Input | undefined) ?? input(port)
      made.connection = port.open ? 'open' : 'closed'
      return made
    })
    const nextOutputs = event.outputs.filter((port) => port.open).map((port) => outputs.get(port.id) ?? output(port))
    inputs.clear()
    outputs.clear()
    for (const port of nextInputs) inputs.set(port.id, port)
    for (const port of nextOutputs) outputs.set(port.id, port)
    access.onstatechange?.()
  })

  if (!(await bridge.connect())) {
    unsubscribe()
    throw new Error('the MIDI helper did not start')
  }
  return access
}
