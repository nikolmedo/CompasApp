// State test for compas-vst-host against Steinberg's mda sample instruments (built with -DCOMPAS_TEST_PLUGIN=ON).
//   node native/test/state.cjs <compas-vst-host> <mda.vst3>
// Two instances of one plugin keep two sounds: a state read from one, changed and given to the other comes back
// from that other changed while the first keeps its own, and the two then play differently. Unloading the first
// leaves the second playing: instances of one module share it, so its exit code never runs under a live instance.
const assert = require('node:assert/strict')
const { HostProcess, MAX_STATE_CHARS, scanModule } = require('../../electron/vst.cjs')

const [exe, plugin] = process.argv.slice(2)
const RATE = 48000
const BLOCK = 512
const BLOCKS = 40

/** Splits a helper state into its component and controller parts (uint32 LE length before each). */
function split(base64) {
  const bytes = Buffer.from(base64, 'base64')
  const component = bytes.readUInt32LE(0)
  return { component: bytes.subarray(4, 4 + component), controller: bytes.subarray(8 + component), bytes }
}

/**
 * The mda plugins store their programs as a VST2 bank: an 'FxBk' header (magic, version, id, fxVersion, program
 * count, current program, 124 spare bytes), then per program an 'FxCk' header (magic, version, id, fxVersion,
 * parameter count, 28-byte name) and its parameters as big-endian floats. The offset of the current program's first
 * parameter.
 */
function firstParamAt(component) {
  const bank = component.indexOf('FxBk')
  assert.ok(bank >= 0, 'the component state is a VST2 bank')
  const current = component.readInt32BE(bank + 20)
  let at = bank
  for (let index = 0; index <= current; index++) at = component.indexOf('FxCk', at + 1)
  assert.ok(at >= 0, 'the bank holds the current program')
  return at + 48
}

/** The state with the current program's first parameter set to `value`. */
function withFirstParam(base64, value) {
  const { component, controller } = split(base64)
  const program = Buffer.from(component)
  program.writeFloatBE(value, firstParamAt(program))
  const sizes = Buffer.alloc(8)
  sizes.writeUInt32LE(program.length, 0)
  sizes.writeUInt32LE(controller.length, 4)
  return Buffer.concat([sizes.subarray(0, 4), program, sizes.subarray(4), controller]).toString('base64')
}

async function main() {
  const scan = await scanModule(exe, plugin)
  const synth = scan.classes?.find((info) => info.name === 'mda JX10')
  assert.ok(synth, `mda JX10 is listed: ${scan.error ?? ''}`)

  const events = []
  const audio = { 1: new Map(), 2: new Map() }
  const host = new HostProcess(exe, {
    onEvent: (event) => events.push(event),
    onAudio: (block) => audio[block.inst]?.set(block.frame, block),
  })
  const deadline = Date.now() + 20_000
  const next = async (match) => {
    for (;;) {
      const index = events.findIndex(match)
      if (index >= 0) return events.splice(index, 1)[0]
      if (Date.now() > deadline) throw new Error('timed out')
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
  }
  // The mda plugins hand a restored state to their processor, which takes it at its next block: render one first.
  const settle = async () => {
    for (const inst of [1, 2]) host.send(`render ${inst} 0 ${BLOCK}`)
    while (!audio[1].has(0) || !audio[2].has(0)) {
      if (Date.now() > deadline) throw new Error('timed out settling')
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    audio[1].clear()
    audio[2].clear()
  }
  const stateOf = async (inst) => {
    host.send(`getstate ${inst}`)
    return (await next((event) => event.event === 'state' && event.inst === inst)).state
  }

  host.send(`load 1 ${RATE} ${BLOCK} ${synth.id} ${plugin}`)
  host.send(`load 2 ${RATE} ${BLOCK} ${synth.id} ${plugin}`)
  await next((event) => event.event === 'loaded' && event.inst === 1)
  await next((event) => event.event === 'loaded' && event.inst === 2)

  const original = await stateOf(1)
  assert.equal(await stateOf(2), original, 'two fresh instances start from the same state')
  const { component } = split(original)
  const value = component.readFloatBE(firstParamAt(component)) > 0.5 ? 0 : 1
  const changed = withFirstParam(original, value)
  assert.notEqual(changed, original)

  host.send(`setstate 2 ${changed}`)
  assert.equal((await next((event) => event.event === 'restored' && event.inst === 2)).ok, true, 'the changed state is accepted')
  await settle()
  assert.equal(await stateOf(2), changed, 'the second instance reads back the state it was given')
  assert.equal(await stateOf(1), original, 'the first instance keeps its own state')

  // Garbage is refused without touching the instance.
  host.send('setstate 2 not-base64!')
  assert.equal((await next((event) => event.event === 'restored' && event.inst === 2)).ok, false)
  host.send('setstate 2 AAAA')
  assert.equal((await next((event) => event.event === 'restored' && event.inst === 2)).ok, false)
  // Longer than the app accepts: the helper refuses it too, and keeps running.
  host.send(`setstate 2 ${'A'.repeat(MAX_STATE_CHARS + 4)}`)
  assert.equal((await next((event) => event.event === 'restored' && event.inst === 2)).ok, false, 'an oversized state is refused')
  await settle()
  assert.equal(await stateOf(2), changed, 'a refused state leaves the instance as it was')

  // Same note on both: different settings, different sound.
  for (const inst of [1, 2]) host.send(`note ${inst} 0 on 60 0.9`)
  for (let i = 0; i < BLOCKS; i++) for (const inst of [1, 2]) host.send(`render ${inst} ${i * BLOCK} ${BLOCK}`)
  while (audio[1].size < BLOCKS || audio[2].size < BLOCKS) {
    if (Date.now() > deadline) throw new Error('timed out waiting for audio')
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  let difference = 0
  let level = 0
  for (const [frame, block] of audio[1]) {
    const other = audio[2].get(frame)
    for (let i = 0; i < block.left.length; i++) {
      difference = Math.max(difference, Math.abs(block.left[i] - other.left[i]))
      level = Math.max(level, Math.abs(block.left[i]))
    }
  }
  assert.ok(level > 0.01, `the first instance sounds (peak ${level})`)
  assert.ok(difference > 0.01, `the two instances play differently (largest difference ${difference})`)

  // Unload the first; the second shares its module and must keep playing.
  host.send('unload 1')
  await next((event) => event.event === 'unloaded' && event.inst === 1)
  audio[2].clear()
  const START = BLOCKS * BLOCK
  host.send(`note 2 ${START} on 64 0.9`)
  for (let i = 0; i < 8; i++) host.send(`render 2 ${START + i * BLOCK} ${BLOCK}`)
  while (audio[2].size < 8) {
    if (Date.now() > deadline) throw new Error('timed out waiting for audio after unload')
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  const after = Math.max(...[...audio[2].values()].flatMap((block) => [...block.left].map(Math.abs)))
  assert.ok(after > 0.01, `the second instance still plays after the first is unloaded (peak ${after})`)
  assert.equal(await stateOf(2), changed, 'and keeps its state')
  await host.quit()
  console.log(`ok: states ${split(original).bytes.length} bytes; instances differ by ${difference.toFixed(3)}; second plays after first unloads`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
