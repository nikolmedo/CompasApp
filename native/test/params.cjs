// Parameter test for compas-vst-host against Steinberg's mda sample instruments (built with -DCOMPAS_TEST_PLUGIN=ON).
//   node native/test/params.cjs <compas-vst-host> <mda.vst3>
// `params` lists the plugin's parameters with titles, defaults, values and the plugin's own display text, and names
// the selected program. `param` reaches the controller (read back by `params`) and the processor (its state changes),
// marks the state changed, is sent back as a `param` event with the value and the plugin's text for it, puts a default
// back exactly, and ignores unknown ids and values outside 0..1. Choosing another program names it and is reported as
// paramsChanged.
const assert = require('node:assert/strict')
const { HostProcess, scanModule } = require('../../electron/vst.cjs')

const [exe, plugin] = process.argv.slice(2)
const RATE = 48000
const BLOCK = 512
const INST = 1

async function main() {
  const scan = await scanModule(exe, plugin)
  const synth = scan.classes?.find((info) => info.name === 'mda JX10')
  assert.ok(synth, `mda JX10 is listed: ${scan.error ?? ''}`)

  const events = []
  const blocks = new Set()
  const host = new HostProcess(exe, { onEvent: (event) => events.push(event), onAudio: (block) => blocks.add(block.frame) })
  const deadline = Date.now() + 20_000
  const next = async (match) => {
    for (;;) {
      const index = events.findIndex(match)
      if (index >= 0) return events.splice(index, 1)[0]
      if (Date.now() > deadline) throw new Error('timed out')
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
  }
  const params = async () => {
    host.send(`params ${INST}`)
    return next((event) => event.event === 'params' && event.inst === INST)
  }
  const stateOf = async () => {
    host.send(`getstate ${INST}`)
    return (await next((event) => event.event === 'state' && event.inst === INST)).state
  }
  // The processor takes a parameter at the render that covers its frame.
  let frame = 0
  const render = async () => {
    const at = frame
    frame += BLOCK
    host.send(`render ${INST} ${at} ${BLOCK}`)
    while (!blocks.has(at)) {
      if (Date.now() > deadline) throw new Error('timed out rendering')
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
  }
  const changes = () => events.filter((event) => event.event === 'changed' && event.inst === INST).length
  const close = (a, b) => Math.abs(a - b) < 1e-6

  host.send(`load ${INST} ${RATE} ${BLOCK} ${synth.id} ${plugin}`)
  await next((event) => event.event === 'loaded' && event.inst === INST)
  events.length = 0

  const first = await params()
  assert.ok(first.params.length > 0, 'the plugin lists parameters')
  assert.equal(first.count, first.params.length, 'count is the whole list for a plugin under the cap')
  for (const param of first.params) {
    assert.ok(Number.isInteger(param.id) && param.id >= 0, `id ${param.id}`)
    assert.ok(typeof param.title === 'string' && param.title.length > 0, `parameter ${param.id} has a title`)
    assert.ok(param.default >= 0 && param.default <= 1, `${param.title}: default ${param.default} in 0..1`)
    assert.ok(param.value >= 0 && param.value <= 1, `${param.title}: value ${param.value} in 0..1`)
    assert.equal(typeof param.text, 'string')
    assert.ok(Number.isInteger(param.steps) && param.steps >= 0)
    for (const flag of ['automate', 'hidden', 'readOnly', 'program', 'list', 'bypass']) assert.equal(typeof param[flag], 'boolean')
  }
  // mda JX10 has a factory program list: the selected program's name is read from it.
  const programParam = first.params.find((param) => param.program)
  assert.ok(programParam, 'mda JX10 has a program-change parameter')
  assert.equal(typeof first.program, 'string', 'the selected program is named')
  assert.equal(first.program, programParam.text, 'the program name matches its parameter')

  // A continuous parameter the app may edit, moved well away from where it is.
  const target = first.params.find((param) => param.automate && !param.hidden && !param.readOnly && !param.program && !param.bypass && param.steps === 0)
  assert.ok(target, 'an editable continuous parameter exists')
  const value = Math.abs(target.value - 0.25) > 0.2 ? 0.25 : 0.75
  const original = await stateOf()

  const echoOf = (id) => next((event) => event.event === 'param' && event.inst === INST && event.id === id)
  host.send(`param ${INST} ${frame} ${target.id} ${value}`)
  await render()
  await next((event) => event.event === 'changed' && event.inst === INST)
  const echo = await echoOf(target.id)
  const moved = (await params()).params.find((param) => param.id === target.id)
  assert.ok(close(moved.value, value), `the controller reads back ${value}, got ${moved.value}`)
  assert.notEqual(moved.text, target.text, `the display text follows the value (${target.text} -> ${moved.text})`)
  // The app shows the plugin's text for a value it set from this echo: the commanded value and the new text.
  assert.ok(close(echo.value, value), `the echo carries ${value}, got ${echo.value}`)
  assert.equal(echo.text, moved.text, 'the echo carries the text for the new value')
  assert.notEqual(await stateOf(), original, 'the processor took the value: the state changed')

  // Reset to the plugin's default.
  host.send(`param ${INST} ${frame} ${target.id} ${target.default}`)
  await render()
  await next((event) => event.event === 'changed' && event.inst === INST)
  const resetEcho = await echoOf(target.id)
  const reset = (await params()).params.find((param) => param.id === target.id)
  assert.ok(close(reset.value, target.default), `reset reads back the default ${target.default}, got ${reset.value}`)
  assert.equal(resetEcho.text, reset.text, 'the reset is echoed with the default text')

  // Ignored: an unknown id, values outside 0..1, garbage. Nothing changes and no change is reported.
  await stateOf()
  const before = changes()
  const echoes = () => events.filter((event) => event.event === 'param' && event.inst === INST).length
  const echoesBefore = echoes()
  const unknown = Math.max(...first.params.map((param) => param.id)) + 1
  for (const line of [`${unknown} 0.5`, `${target.id} 1.5`, `${target.id} -0.1`, `${target.id} nan`, `${target.id} x`, `${target.id}`]) {
    host.send(`param ${INST} ${frame} ${line}`)
  }
  await render()
  const after = (await params()).params.find((param) => param.id === target.id)
  assert.ok(close(after.value, target.default), `ignored commands leave the value at ${target.default}, got ${after.value}`)
  assert.equal(changes(), before, 'ignored commands report no change')
  assert.equal(echoes(), echoesBefore, 'ignored commands are not echoed')

  // Choosing another program names it.
  const steps = programParam.steps
  assert.ok(steps > 0, 'the program list has more than one entry')
  // mda's processor switches program at its next block and its controller then reports new values (restartComponent):
  // the helper passes that on as paramsChanged.
  host.send(`param ${INST} ${frame} ${programParam.id} ${1 / steps}`)
  await render()
  await render()
  await next((event) => event.event === 'paramsChanged' && event.inst === INST)
  const second = await params()
  const chosen = second.params.find((param) => param.id === programParam.id)
  assert.equal(second.program, chosen.text, 'the program name follows the program-change parameter')
  assert.notEqual(second.program, first.program, `another program is named (${first.program} -> ${second.program})`)
  const followed = second.params.filter((param) => !param.program && !close(param.value, first.params.find((old) => old.id === param.id).value))
  assert.ok(followed.length > 0, 'the new program brings its own values')

  // An instance that is not loaded gets no reply and does not stop the helper.
  host.send('params 99')
  host.send('param 99 0 0 0.5')
  assert.equal((await params()).inst, INST)

  await host.quit()
  console.log(`ok: ${first.params.length} parameters; ${target.title} ${target.text} -> ${moved.text} -> ${reset.text}; program "${first.program}" -> "${second.program}"`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
