// Smoke test for compas-midi-host. Needs no MIDI device, so it runs in CI.
//   node native/test/midi.cjs <compas-midi-host.exe>
// Checks that the helper starts, lists ports on connect, answers pings (also after a send to an unknown port and a
// malformed line), gives the ports back on release, exits on quit by itself, and exits when the process named by
// --parent is gone, so it never outlives the app.
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { MidiProcess } = require('../../electron/midiHost.cjs')

const [exe] = process.argv.slice(2)

const until = async (ok, what, ms = 5000) => {
  const end = Date.now() + ms
  while (!ok()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

async function main() {
  const events = []
  let exited = false
  const helper = new MidiProcess(exe, { onEvent: (event) => events.push(event), onExit: () => (exited = true) })
  await until(() => events.some((event) => event.type === 'ready'), 'ready')

  helper.send('connect')
  await until(() => events.some((event) => event.type === 'ports'), 'the port list')
  const ports = events.find((event) => event.type === 'ports')
  assert.ok(Array.isArray(ports.inputs) && Array.isArray(ports.outputs), 'ports lists inputs and outputs')

  const before = helper.lastPong
  helper.send('send out:nothing#0 0 f8')
  helper.send('send garbage')
  helper.send('bogus command')
  await new Promise((resolve) => setTimeout(resolve, 20))
  helper.ping()
  await until(() => helper.lastPong > before, 'a pong after bad input')

  events.length = 0
  helper.send('release')
  await until(() => events.some((event) => event.type === 'ports'), 'the port list after release')
  const released = events.find((event) => event.type === 'ports')
  assert.equal(released.inputs.length + released.outputs.length, 0, 'release closes every port')

  const quitAt = Date.now()
  await helper.quit(3000)
  assert.ok(exited, 'the helper exited')
  assert.ok(Date.now() - quitAt < 2000, 'quit ends the helper itself, before the kill')

  // A stand-in for the app: the helper watches it through --parent and must end when it is killed.
  const app = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
  const orphan = spawn(exe, ['--parent', String(app.pid)], { stdio: ['pipe', 'ignore', 'ignore'] })
  let orphanExited = false
  orphan.on('exit', () => (orphanExited = true))
  await new Promise((resolve) => setTimeout(resolve, 300))
  assert.ok(!orphanExited, 'the helper keeps running while its app runs')
  app.kill()
  await until(() => orphanExited, 'the helper to exit after its app', 3000)
  console.log('compas-midi-host smoke test passed')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
