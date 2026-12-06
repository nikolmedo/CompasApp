// The MIDI helper (compas-midi-host) without Electron: the checks on what the page may send, the checks on what the
// helper reports, and the supervised process. Windows only; see odd/tasks/midi-helper.md.
const { spawn } = require('node:child_process')

const MAX_SEND_BYTES = 4096
const MAX_DELAY_MS = 2000
const MAX_PORTS = 64
const MAX_NAME = 128
const MAX_MESSAGE_BYTES = 65536
// The only SysEx the app sends: Akai's frame (F0 47 00 5D) with the screen and pad light ids listed in AGENTS.md.
// Other ids change device settings or enter firmware update mode.
const AKAI = [0xf0, 0x47, 0x00, 0x5d]
const SYSEX_IDS = new Set([0x10, 0x14, 0x19, 0x1c, 0x70])
// The one message outside that frame: the universal identity request to all devices. It asks a device to say who it is
// and changes nothing. Compared byte for byte, so no other message of the 0x7E family gets through.
const IDENTITY_REQUEST = [0xf0, 0x7e, 0x7f, 0x06, 0x01, 0xf7]

const isByte = (value) => Number.isInteger(value) && value >= 0 && value <= 255
const hex = (data) => data.map((byte) => byte.toString(16).padStart(2, '0')).join('')

/** Bytes in a channel or system message, by its status byte; 0 for SysEx and for what is not a status byte. */
function messageLength(status) {
  if (status >= 0xf8) return 1
  if (status >= 0xf0) return status === 0xf1 || status === 0xf3 ? 2 : status === 0xf2 ? 3 : status === 0xf6 ? 1 : 0
  if (status >= 0xc0 && status < 0xe0) return 2
  return status >= 0x80 ? 3 : 0
}

/** Whether the page may send `data`: one whole short message, the identity request, or one Akai SysEx with an allowed id. */
function isAllowedMessage(data) {
  if (!Array.isArray(data) || data.length === 0 || data.length > MAX_SEND_BYTES || !data.every(isByte)) return false
  if (data[0] === 0xf0) {
    if (data.length === IDENTITY_REQUEST.length && IDENTITY_REQUEST.every((byte, i) => data[i] === byte)) return true
    if (data.length < 8 || data[data.length - 1] !== 0xf7) return false
    if (AKAI.some((byte, i) => data[i] !== byte) || !SYSEX_IDS.has(data[4])) return false
    return data.slice(1, -1).every((byte) => byte < 0x80)
  }
  const length = messageLength(data[0])
  return length > 0 && data.length === length && data.slice(1).every((byte) => byte < 0x80)
}

/**
 * The helper command for a send from the page, or null when anything is off: a port the helper did not report as
 * open, a message that is not allowed, or a delay that is not a number.
 */
function sendCommand(openOutputs, port, data, delayMs = 0) {
  if (typeof port !== 'string' || !openOutputs.has(port) || /[\r\n]/.test(port)) return null
  if (!isAllowedMessage(data)) return null
  if (typeof delayMs !== 'number' || !Number.isFinite(delayMs)) return null
  const delay = Math.round(Math.min(MAX_DELAY_MS, Math.max(0, delayMs)))
  return `send ${port} ${delay} ${hex(data)}`
}

function portList(value) {
  if (!Array.isArray(value)) return []
  return value
    .slice(0, MAX_PORTS)
    .filter((port) => port && typeof port.id === 'string' && typeof port.name === 'string')
    .map((port) => ({ id: port.id.slice(0, MAX_NAME * 2), name: port.name.slice(0, MAX_NAME), open: port.open === true }))
}

/** What the page gets from a helper event: only known types and fields, bytes as numbers. Null drops it. */
function helperEvent(event) {
  if (!event || typeof event !== 'object') return null
  if (event.type === 'ports') return { type: 'ports', inputs: portList(event.inputs), outputs: portList(event.outputs) }
  if (event.type === 'midi') {
    if (typeof event.port !== 'string' || typeof event.data !== 'string') return null
    if (!/^(?:[0-9a-f]{2})+$/.test(event.data) || event.data.length > MAX_MESSAGE_BYTES * 2) return null
    const data = []
    for (let i = 0; i < event.data.length; i += 2) data.push(parseInt(event.data.slice(i, i + 2), 16))
    return { type: 'midi', port: event.port, data }
  }
  return null
}

/**
 * The running helper. `onEvent(json)` gets every reply line, `onExit()` a crash, a kill or a stop. `ping()` asks for a
 * pong; `answering(now, limitMs)` says whether one came back recently, which the supervisor uses to spot a helper
 * stuck in a MIDI driver.
 */
class MidiProcess {
  constructor(exe, { onEvent, onExit, args = [] } = {}) {
    this.child = spawn(exe, ['--parent', String(process.pid), ...args], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
    this.alive = true
    this.pings = 0
    this.lastPong = Date.now()
    let rest = ''
    this.child.stdout.on('data', (chunk) => {
      rest += chunk.toString('utf8')
      if (rest.length > 4 * MAX_MESSAGE_BYTES) return this.kill()
      const lines = rest.split('\n')
      rest = lines.pop()
      for (const line of lines) {
        let event
        try {
          event = JSON.parse(line)
        } catch {
          continue
        }
        if (event?.type === 'pong') this.lastPong = Date.now()
        else onEvent?.(event)
      }
    })
    this.child.stdin.on('error', () => {})
    const stopped = () => {
      if (!this.alive) return
      this.alive = false
      onExit?.()
    }
    this.child.on('error', stopped)
    this.child.on('exit', stopped)
  }

  send(line) {
    if (this.alive && !/[\r\n]/.test(line)) this.child.stdin.write(line + '\n')
  }

  ping() {
    this.send(`ping ${++this.pings}`)
  }

  answering(now, limitMs) {
    return now - this.lastPong < limitMs
  }

  /** Asks the helper to give the ports back and exit; kills it when it is still running after `graceMs`. */
  quit(graceMs = 1500) {
    if (!this.alive) return Promise.resolve()
    this.send('quit')
    this.child.stdin.end()
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.kill()
        resolve()
      }, graceMs)
      this.child.once('exit', () => {
        clearTimeout(timer)
        resolve()
      })
    })
  }

  kill() {
    if (this.alive) this.child.kill()
  }
}

module.exports = { helperEvent, isAllowedMessage, MAX_DELAY_MS, MidiProcess, sendCommand }
