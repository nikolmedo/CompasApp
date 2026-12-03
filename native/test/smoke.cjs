// Smoke test for compas-vst-host against Steinberg's mda sample instruments (built with -DCOMPAS_TEST_PLUGIN=ON).
//   node native/test/smoke.cjs <compas-vst-host> <mda.vst3>
// Checks that the scan lists mda Piano as an instrument, that every requested block comes back, and that a note
// sent ahead of time starts on its own sample frame and not before, and that alloff drops notes scheduled after it and
// releases a note already sounding whose note-off was sent with it (how loop notes arrive).
const assert = require('node:assert/strict')
const { HostProcess, isInstrument, scanModule } = require('../../electron/vst.cjs')

const [exe, plugin] = process.argv.slice(2)
const RATE = 48000
const BLOCK = 512
const NOTE_FRAME = 1000

async function main() {
  const scan = await scanModule(exe, plugin)
  assert.ok(scan.classes, `scan failed: ${scan.error}`)
  const piano = scan.classes.find((info) => info.name === 'mda Piano')
  assert.ok(piano && isInstrument(piano), 'mda Piano is listed as an instrument')
  const synth = scan.classes.find((info) => info.name === 'mda JX10')
  assert.ok(synth && isInstrument(synth), 'mda JX10 is listed as an instrument')

  const blocks = new Map()
  const stopped = new Map()
  const sustained = { 3: new Map(), 4: new Map() }
  const loaded = {}
  const history = {}
  const host = new HostProcess(exe, {
    onEvent: (event) => {
      if (!event.inst) return
      ;(history[event.inst] ??= []).push(event.event)
      if (event.event !== 'unloaded') loaded[event.inst] = event
    },
    onAudio: (audio) => (sustained[audio.inst] ?? (audio.inst === 2 ? stopped : blocks)).set(audio.frame, audio),
  })
  const deadline = Date.now() + 20_000
  const until = async (ready) => {
    while (!ready()) {
      if (Date.now() > deadline) throw new Error('timed out')
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
  }
  host.send(`load 1 ${RATE} ${BLOCK} ${piano.id} ${plugin}`)
  host.send(`load 2 ${RATE} ${BLOCK} ${piano.id} ${plugin}`)
  host.send(`load 3 ${RATE} ${BLOCK} ${synth.id} ${plugin}`)
  host.send(`load 4 ${RATE} ${BLOCK} ${synth.id} ${plugin}`)
  await until(() => loaded[1] && loaded[2] && loaded[3] && loaded[4])
  // A held synth note sent with its note-off far ahead, like a loop note, then Stop while it sounds (instance 3).
  // It must end exactly like the same note released by a plain note-off at that frame (instance 4).
  const STOP = 8 * BLOCK
  host.send(`note 3 ${NOTE_FRAME} on 60 0.9`)
  host.send(`note 3 ${RATE * 4} off 60 0`)
  host.send(`note 4 ${NOTE_FRAME} on 60 0.9`)
  host.send(`note 4 ${STOP} off 60 0`)
  for (let i = 0; i < 8; i++) for (const inst of [3, 4]) host.send(`render ${inst} ${i * BLOCK} ${BLOCK}`)
  host.send(`alloff 3 ${STOP}`)
  const SUSTAIN_BLOCKS = 94
  for (let i = 8; i < SUSTAIN_BLOCKS; i++) for (const inst of [3, 4]) host.send(`render ${inst} ${i * BLOCK} ${BLOCK}`)
  assert.equal(loaded[1].event, 'loaded', JSON.stringify(loaded[1]))
  assert.equal(loaded[2].event, 'loaded', JSON.stringify(loaded[2]))
  // mda Piano has no custom view: the host must not offer a window it cannot open.
  assert.equal(loaded[1].editor, false, 'mda Piano reports no editor')
  // Stop pressed before a scheduled note's time: that note must never sound.
  host.send(`note 2 ${NOTE_FRAME * 8} on 60 0.9`)
  host.send(`alloff 2 ${NOTE_FRAME * 4}`)
  // Many overlapping notes: the mda plugins print debug text to stdout then, which must not reach the protocol.
  for (let i = 0; i < 24; i++) host.send(`note 1 ${NOTE_FRAME + i * 600} on ${48 + i} 0.9`)
  const count = RATE / BLOCK
  for (let i = 0; i < count; i++) host.send(`render 1 ${i * BLOCK} ${BLOCK}`)
  for (let i = 0; i < 32; i++) host.send(`render 2 ${i * BLOCK} ${BLOCK}`)
  await until(() => blocks.size >= Math.floor(count) && stopped.size >= 32 && sustained[3].size >= SUSTAIN_BLOCKS && sustained[4].size >= SUSTAIN_BLOCKS)
  // Unloaded right behind its load, while it may still be loading: the instance must end up released, not orphaned.
  host.send(`load 5 ${RATE} ${BLOCK} ${piano.id} ${plugin}`)
  host.send('unload 5')
  await until(() => history[5]?.includes('unloaded'))
  assert.deepEqual(history[5].filter((name) => name !== 'loaded'), ['unloaded'], `instance 5 events: ${history[5]}`)
  host.quit()

  let first = -1
  for (const [frame, audio] of [...blocks].sort((a, b) => a[0] - b[0])) {
    const at = audio.left.findIndex((value) => Math.abs(value) > 1e-4)
    if (at >= 0) {
      first = frame + at
      break
    }
  }
  assert.ok(first >= NOTE_FRAME && first < NOTE_FRAME + 64, `first sound at frame ${first}, note at ${NOTE_FRAME}`)
  const loud = [...stopped.values()].some((audio) => audio.left.some((value) => Math.abs(value) > 1e-4))
  assert.ok(!loud, 'a note scheduled after alloff stays silent')
  const tail = (map) => {
    const last = map.get((SUSTAIN_BLOCKS - 1) * BLOCK)
    return Math.max(...last.left.map(Math.abs))
  }
  assert.ok(Math.abs(tail(sustained[3]) - tail(sustained[4])) <= tail(sustained[4]) * 0.05 + 1e-4,
    `alloff released the sounding note like a note-off (${tail(sustained[3])} vs ${tail(sustained[4])})`)
  console.log(`ok: ${blocks.size} blocks, first sound at frame ${first} for a note at ${NOTE_FRAME}; alloff dropped a later note`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
