// MIDI on Windows through compas-midi-host instead of Chromium's Web MIDI, which freezes the page when a device is
// unplugged there. Main starts the helper, restarts it when it exits or stops answering, and passes checked messages
// between it and the page. See odd/tasks/midi-helper.md.
const { app, ipcMain } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { helperEvent, MidiProcess, sendCommand } = require('./midiHost.cjs')

const PING_EVERY_MS = 1000
// A helper that has not answered for this long is stuck in a MIDI driver: it is killed and started again.
const ANSWER_WITHIN_MS = 4000
const RESTART_AFTER_MS = 1000

function helperPath() {
  if (process.platform !== 'win32') return null
  const exe = 'compas-midi-host.exe'
  const candidates = app.isPackaged
    ? [path.join(process.resourcesPath, 'vst-host', exe)]
    : [path.join(__dirname, '..', 'native', 'build', 'Release', exe), path.join(__dirname, '..', 'native', 'build', exe)]
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? null
}

let host = null
let wanted = false
let quitting = false
let restartTimer = null
let pingTimer = null
let openOutputs = new Set()
const pages = new Set()

function broadcast(payload) {
  for (const page of pages) {
    if (page.isDestroyed()) pages.delete(page)
    else page.send('midi:event', payload)
  }
}

function start() {
  if (host?.alive || quitting) return host
  const exe = helperPath()
  if (!exe) return null
  const started = new MidiProcess(exe, {
    onEvent: (event) => {
      if (event.type === 'ready') {
        if (wanted) started.send('connect')
        return
      }
      const payload = helperEvent(event)
      if (!payload) return
      if (payload.type === 'ports') openOutputs = new Set(payload.outputs.filter((port) => port.open).map((port) => port.id))
      broadcast(payload)
    },
    onExit: () => {
      if (host !== started) return
      host = null
      openOutputs = new Set()
      clearInterval(pingTimer)
      // The page sees every port go, which releases whatever the device was holding, then the new list.
      broadcast({ type: 'ports', inputs: [], outputs: [] })
      if (wanted && !quitting) {
        clearTimeout(restartTimer)
        restartTimer = setTimeout(start, RESTART_AFTER_MS)
      }
    },
  })
  host = started
  clearInterval(pingTimer)
  pingTimer = setInterval(() => {
    if (host !== started) return
    if (!started.answering(Date.now(), ANSWER_WITHIN_MS)) started.kill()
    else started.ping()
  }, PING_EVERY_MS)
  return host
}

function registerMidi(fromApp) {
  ipcMain.handle('midi:available', (event) => fromApp(event) && helperPath() !== null)
  ipcMain.handle('midi:connect', (event) => {
    if (!fromApp(event)) return false
    pages.add(event.sender)
    wanted = true
    if (host?.alive) host.send('connect')
    return start() !== null
  })
  ipcMain.handle('midi:release', (event) => {
    if (!fromApp(event)) return
    wanted = false
    host?.send('release')
  })
  // Fire and forget, like MIDIOutput.send: clock pulses and lights go out many times a second.
  ipcMain.on('midi:send', (event, port, data, delayMs) => {
    if (!fromApp(event) || !host?.alive) return
    const line = sendCommand(openOutputs, port, data, delayMs)
    if (line) host.send(line)
  })
  // Hold the quit (an update's too) until the helper has given the ports back and gone; it is killed if it hangs.
  let released = false
  app.on('will-quit', (event) => {
    quitting = true
    clearTimeout(restartTimer)
    clearInterval(pingTimer)
    if (released || !host?.alive) return
    event.preventDefault()
    released = true
    void host.quit().then(() => app.quit())
  })
}

module.exports = { registerMidi }
