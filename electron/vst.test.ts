import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import vst from './vst.cjs'

const { commandFor, paramEvent, isState, MAX_STATE_CHARS, defaultFolders, findModules, FrameReader, readAudio, parseClasses, isInstrument, scanFolders, HostProcess, CrashGuard, RestoreWatch, RESTORE_SETTLE_MS, MAX_RENDER_FRAMES } = vst

/** A fake file system: paths ending in / are folders, others are files with a size and modification time. */
function fakeFs(tree: Record<string, { size: number; mtimeMs: number } | 'dir'>) {
  const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/$/, '')
  return {
    readdirSync(dir: string) {
      const base = norm(dir)
      if (tree[base] !== 'dir') throw new Error('ENOENT')
      const names = new Set<string>()
      for (const key of Object.keys(tree)) if (key.startsWith(base + '/')) names.add(key.slice(base.length + 1).split('/')[0])
      return [...names].map((name) => {
        const kind = tree[`${base}/${name}`]
        return { name, isFile: () => kind !== 'dir', isDirectory: () => kind === 'dir' }
      })
    },
    statSync(p: string) {
      const kind = tree[norm(p)]
      if (!kind) throw new Error('ENOENT')
      return kind === 'dir' ? { size: 0, mtimeMs: 1 } : kind
    },
  }
}

function frame(type: number, body: Buffer) {
  const head = Buffer.alloc(5)
  head.writeUInt32LE(body.length + 1, 0)
  head[4] = type
  return Buffer.concat([head, body])
}

describe('defaultFolders', () => {
  it('uses the VST3 folders of each platform', () => {
    expect(defaultFolders('win32', 'C:\\Users\\me')).toEqual(['C:\\Program Files\\Common Files\\VST3'])
    expect(defaultFolders('darwin', '/Users/me')).toEqual(['/Library/Audio/Plug-Ins/VST3', '/Users/me/Library/Audio/Plug-Ins/VST3'])
  })
})

describe('findModules', () => {
  it('finds single-file modules and bundles, follows vendor folders, never looks inside a bundle', () => {
    const fs = fakeFs({
      '/vst3': 'dir',
      '/vst3/Drums.vst3': { size: 10, mtimeMs: 1 },
      '/vst3/Vendor': 'dir',
      '/vst3/Vendor/Synth.vst3': 'dir',
      '/vst3/Vendor/Synth.vst3/Contents': 'dir',
      '/vst3/Vendor/Synth.vst3/Contents/Inner.vst3': { size: 1, mtimeMs: 1 },
      '/vst3/readme.txt': { size: 1, mtimeMs: 1 },
    })
    expect(findModules('/vst3', fs).map((p: string) => p.replace(/\\/g, '/'))).toEqual(['/vst3/Drums.vst3', '/vst3/Vendor/Synth.vst3'])
  })

  it('returns nothing for a folder that does not exist', () => {
    expect(findModules('/missing', fakeFs({}))).toEqual([])
  })
})

describe('FrameReader', () => {
  it('reassembles frames split across chunks and keeps several in one chunk apart', () => {
    const a = frame(1, Buffer.from('{"event":"ready"}'))
    const b = frame(1, Buffer.from('{"event":"loaded"}'))
    const all = Buffer.concat([a, b])
    const reader = new FrameReader()
    expect(reader.push(all.subarray(0, 3))).toEqual([])
    const frames = reader.push(all.subarray(3))
    expect(frames.map((f: { body: Buffer }) => f.body.toString())).toEqual(['{"event":"ready"}', '{"event":"loaded"}'])
  })

  it('reads an audio frame into its instance, frame and channels', () => {
    const body = Buffer.alloc(16 + 4 * 4)
    body.writeUInt32LE(7, 0)
    body.writeUInt32LE(2, 4)
    body.writeBigInt64LE(96000n, 8)
    ;[0.5, -0.5, 0.25, -0.25].forEach((v, i) => body.writeFloatLE(v, 16 + i * 4))
    const [only] = new FrameReader().push(frame(2, body))
    const audio = readAudio(only.body)
    expect(audio.inst).toBe(7)
    expect(audio.frame).toBe(96000)
    expect([...audio.left]).toEqual([0.5, -0.5])
    expect([...audio.right]).toEqual([0.25, -0.25])
  })

  it('refuses a frame longer than any reply the helper sends, before buffering it', () => {
    const header = Buffer.alloc(5)
    header.writeUInt32LE(64 * 1024 * 1024, 0)
    expect(() => new FrameReader().push(header)).toThrow()
  })

  it('refuses audio whose sample count does not match its body', () => {
    const body = Buffer.alloc(16 + 4 * 4)
    body.writeUInt32LE(7, 0)
    body.writeUInt32LE(3, 4)
    expect(() => readAudio(body)).toThrow()
    const huge = Buffer.alloc(16)
    huge.writeUInt32LE(MAX_RENDER_FRAMES + 1, 4)
    expect(() => readAudio(huge)).toThrow()
  })
})

describe('HostProcess', () => {
  it('reports a helper that could not start as stopped, once', async () => {
    const exits: unknown[] = []
    const host = new HostProcess('/no/such/compas-vst-host', { onExit: (code: unknown) => exits.push(code) })
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(host.alive).toBe(false)
    expect(exits).toHaveLength(1)
  })
})

describe('parseClasses', () => {
  it('keeps classes with a 32-digit id and a name, and drops the rest', () => {
    const classes = parseClasses({
      classes: [
        { id: 'ABCDEF019182FAEB4149526D4D755379', name: 'DrumSynth', vendor: 'AIR Music Technology', subCategories: 'Instrument|Synth' },
        { id: 'not-an-id', name: 'Broken' },
        { id: 'A77EA27C1F184322BBD2AD9373A2B7A0', name: '' },
      ],
    })
    expect(classes).toEqual([
      { id: 'ABCDEF019182FAEB4149526D4D755379', name: 'DrumSynth', vendor: 'AIR Music Technology', subCategories: 'Instrument|Synth' },
    ])
    expect(parseClasses({ error: 'could not load' })).toEqual([])
  })

  it('tells instruments from effects by their sub-categories', () => {
    expect(isInstrument({ subCategories: 'Instrument|Synth' })).toBe(true)
    expect(isInstrument({ subCategories: 'Fx|Delay' })).toBe(false)
  })
})

describe('scanFolders', () => {
  const synth = { id: 'A77EA27C1F184322BBD2AD9373A2B7A0', name: 'mda Piano', vendor: 'mda', subCategories: 'Instrument|Synth' }
  const delay = { id: 'B77EA27C1F184322BBD2AD9373A2B7A0', name: 'Delay', vendor: 'mda', subCategories: 'Fx|Delay' }

  it('lists instruments only, and loads a module again only when it changed', async () => {
    const tree: Record<string, { size: number; mtimeMs: number } | 'dir'> = {
      '/vst3': 'dir',
      '/vst3/mda.vst3': { size: 10, mtimeMs: 5 },
    }
    const scanned: string[] = []
    const scan = async (p: string) => {
      scanned.push(p)
      return { classes: [synth, delay] }
    }
    const first = await scanFolders(['/vst3'], {}, scan, fakeFs(tree))
    expect(first.plugins.map((p: { name: string }) => p.name)).toEqual(['mda Piano'])
    expect(first.plugins[0].folder).toBe('/vst3')

    const again = await scanFolders(['/vst3'], first.cache, scan, fakeFs(tree))
    expect(scanned).toHaveLength(1)
    expect(again.plugins).toEqual(first.plugins)

    tree['/vst3/mda.vst3'] = { size: 11, mtimeMs: 6 }
    await scanFolders(['/vst3'], again.cache, scan, fakeFs(tree))
    expect(scanned).toHaveLength(2)
  })

  it('remembers a module that failed, without listing it', async () => {
    const tree = { '/vst3': 'dir' as const, '/vst3/bad.vst3': { size: 1, mtimeMs: 1 } }
    const result = await scanFolders(['/vst3'], {}, async () => ({ error: 'crashed' }), fakeFs(tree))
    expect(result.plugins).toEqual([])
    expect(Object.values(result.cache)[0]).toMatchObject({ error: 'crashed' })
  })

  it('tries a failed module again when asked to, and keeps it failed on an ordinary list', async () => {
    const tree = { '/vst3': 'dir' as const, '/vst3/slow.vst3': { size: 1, mtimeMs: 1 } }
    const failed = await scanFolders(['/vst3'], {}, async () => ({ error: 'timed out' }), fakeFs(tree))
    const ok = async () => ({ classes: [synth] })
    const listed = await scanFolders(['/vst3'], failed.cache, ok, fakeFs(tree))
    expect(listed.plugins).toEqual([])
    const retried = await scanFolders(['/vst3'], failed.cache, ok, fakeFs(tree), { retryFailed: true })
    expect(retried.plugins.map((p: { name: string }) => p.name)).toEqual(['mda Piano'])
  })
})

describe('commandFor', () => {
  it('turns stream messages into commands for their own instance only', () => {
    expect(commandFor(3, { t: 'render', frame: 4096, frames: 256 })).toBe('render 3 4096 256')
    expect(commandFor(3, { t: 'note', frame: 1000.4, on: true, pitch: 60, velocity: 0.8 })).toBe('note 3 1000 on 60 0.8000')
    expect(commandFor(3, { t: 'note', frame: 1200, on: false, pitch: 60, velocity: 0 })).toBe('note 3 1200 off 60 0.0000')
    expect(commandFor(3, { t: 'cc', frame: 0, controller: 64, value: 1 })).toBe('cc 3 0 64 1.00000')
    expect(commandFor(3, { t: 'alloff', frame: 10 })).toBe('alloff 3 10')
    expect(commandFor(3, { t: 'tempo', bpm: 128 })).toBe('tempo 128.000')
  })

  it('refuses anything out of range or not a stream message, so no text from the page reaches the helper', () => {
    expect(commandFor(3, { t: 'load', frame: 0 })).toBeNull()
    expect(commandFor(3, { t: 'note', frame: 0, on: true, pitch: 128, velocity: 1 })).toBeNull()
    expect(commandFor(3, { t: 'note', frame: 0, on: true, pitch: '60\nquit', velocity: 1 })).toBeNull()
    expect(commandFor(3, { t: 'render', frame: -1, frames: 256 })).toBeNull()
    expect(commandFor(3, { t: 'render', frame: 0, frames: 100000 })).toBeNull()
    expect(commandFor(3, { t: 'cc', frame: 0, controller: 64, value: 2 })).toBeNull()
    expect(commandFor(3, 'quit')).toBeNull()
    expect(commandFor(3, { t: 'tempo', bpm: 1000 })).toBeNull()
    expect(commandFor(3, { t: 'render', frame: 0, frames: MAX_RENDER_FRAMES + 1 })).toBeNull()
  })

  it('sets a plugin parameter by integer id to a value in 0..1, and asks for the list without a frame', () => {
    expect(commandFor(3, { t: 'param', frame: 2048.4, id: 4294967295, value: 0.25 })).toBe('param 3 2048 4294967295 0.250000')
    expect(commandFor(3, { t: 'param', frame: 0, id: 0, value: 1 })).toBe('param 3 0 0 1.000000')
    expect(commandFor(3, { t: 'params' })).toBe('params 3')
    expect(commandFor(3, { t: 'params', frame: 'x' })).toBe('params 3')
  })

  it('refuses a parameter that is not an integer id in range or a value outside 0..1', () => {
    for (const bad of [
      { t: 'param', frame: 0, id: -1, value: 0.5 },
      { t: 'param', frame: 0, id: 4294967296, value: 0.5 },
      { t: 'param', frame: 0, id: 1.5, value: 0.5 },
      { t: 'param', frame: 0, id: '7', value: 0.5 },
      { t: 'param', frame: 0, id: '7\nquit', value: 0.5 },
      { t: 'param', frame: 0, id: Number.NaN, value: 0.5 },
      { t: 'param', frame: 0, value: 0.5 },
      { t: 'param', frame: 0, id: 7, value: 1.5 },
      { t: 'param', frame: 0, id: 7, value: -0.1 },
      { t: 'param', frame: 0, id: 7, value: Number.NaN },
      { t: 'param', frame: 0, id: 7, value: Infinity },
      { t: 'param', frame: 0, id: 7, value: '0.5' },
      { t: 'param', frame: 0, id: 7 },
      { t: 'param', frame: -1, id: 7, value: 0.5 },
      { t: 'param', id: 7, value: 0.5 },
    ]) {
      expect(commandFor(3, bad), JSON.stringify(bad)).toBeNull()
    }
  })
})

describe('paramEvent', () => {
  const entry = (over: object = {}) => ({
    id: 12, title: 'Cutoff', shortTitle: 'Cut', units: 'Hz', steps: 0, default: 0.5, value: 0.25, text: '440',
    automate: true, hidden: false, readOnly: false, program: false, list: false, bypass: false, ...over,
  })

  it('passes a parameter list on with only the fields the page reads', () => {
    expect(paramEvent({ event: 'params', inst: 4, program: 'Init', count: 1, params: [{ ...entry(), extra: 'x' }] })).toEqual({
      type: 'params', inst: 4, program: 'Init', count: 1, params: [entry()],
    })
    expect(paramEvent({ event: 'params', inst: 4, program: null, count: 0, params: [] })).toEqual({ type: 'params', inst: 4, program: null, count: 0, params: [] })
    expect(paramEvent({ event: 'param', inst: 4, id: 12, value: 0.5, text: '1 kHz' })).toEqual({ type: 'param', inst: 4, id: 12, value: 0.5, text: '1 kHz' })
    expect(paramEvent({ event: 'paramsChanged', inst: 4 })).toEqual({ type: 'paramsChanged', inst: 4 })
  })

  it('cuts strings, clamps numbers and keeps booleans as booleans', () => {
    const long = 'é'.repeat(100)
    const [param] = paramEvent({
      event: 'params', inst: 4, program: long, count: 1,
      params: [entry({ title: long, shortTitle: 7, units: null, text: long, steps: 2e6, default: 2, value: -1, automate: 'yes', hidden: 1, readOnly: true })],
    }).params
    expect(param.title).toBe('é'.repeat(64))
    expect(param).toMatchObject({ shortTitle: '', units: '', steps: 1e6, default: 1, value: 0, automate: false, hidden: false, readOnly: true })
    expect(paramEvent({ event: 'params', inst: 4, program: long, count: 1, params: [] }).program).toBe('é'.repeat(64))
    expect(paramEvent({ event: 'params', inst: 4, program: 5, count: 1, params: [] }).program).toBeNull()
    expect(paramEvent({ event: 'param', inst: 4, id: 12, value: Number.NaN, text: 3 })).toEqual({ type: 'param', inst: 4, id: 12, value: 0, text: '' })
    expect(paramEvent({ event: 'params', inst: 4, program: null, count: 1, params: [entry({ steps: 2.5, default: Infinity })] }).params[0]).toMatchObject({ steps: 0, default: 0 })
  })

  it('keeps at most 512 parameters and drops entries without a valid id', () => {
    const params = Array.from({ length: 600 }, (_, id) => entry({ id }))
    const event = paramEvent({ event: 'params', inst: 4, program: null, count: 2000, params })
    expect(event.params).toHaveLength(512)
    expect(event.count).toBe(2000)
    const ids = paramEvent({ event: 'params', inst: 4, program: null, count: 4, params: [entry({ id: -1 }), entry({ id: 1.5 }), entry({ id: '3' }), entry({ id: 3 }), null] }).params
    expect(ids.map((param: { id: number }) => param.id)).toEqual([3])
  })

  it('refuses events it does not know and malformed ones', () => {
    expect(paramEvent({ event: 'state', inst: 4, state: 'AAAA' })).toBeNull()
    expect(paramEvent({ event: 'param', inst: 4, id: 4294967296, value: 0.5, text: '' })).toBeNull()
    expect(paramEvent({ event: 'param', inst: 4, value: 0.5, text: '' })).toBeNull()
    expect(paramEvent({ event: 'params', inst: 4, program: null, count: 1, params: 'x' })).toBeNull()
    expect(paramEvent({ event: 'params', inst: 4.5, program: null, count: 0, params: [] })).toBeNull()
    expect(paramEvent(null)).toBeNull()
  })
})

describe('CrashGuard', () => {
  const PIANO = 'A77EA27C1F184322BBD2AD9373A2B7A0'
  const SYNTH = 'B77EA27C1F184322BBD2AD9373A2B7A0'

  it('blocks a plugin that took the helper down twice while loading, and only that one', () => {
    const guard = new CrashGuard(2)
    guard.crashed([PIANO])
    expect(guard.blocked(PIANO)).toBe(false)
    guard.crashed([PIANO, SYNTH])
    expect(guard.blocked(PIANO)).toBe(true)
    expect(guard.blocked(SYNTH)).toBe(false)
  })

  it('gives every plugin another chance after a rescan', () => {
    const guard = new CrashGuard(2)
    guard.crashed([PIANO])
    guard.crashed([PIANO])
    guard.clear()
    expect(guard.blocked(PIANO)).toBe(false)
  })
})

describe('isState', () => {
  it('accepts base64 up to the size limit, which is what the helper sends and takes', () => {
    expect(isState('')).toBe(false)
    expect(isState('AAAA')).toBe(true)
    expect(isState('AAAAAA==')).toBe(true)
    expect(isState('A'.repeat(MAX_STATE_CHARS))).toBe(true)
    expect(isState('A'.repeat(MAX_STATE_CHARS + 4))).toBe(false)
  })

  it('refuses anything that could break the helper command line or is not base64', () => {
    for (const bad of ['AAA', 'AA=A', 'AAAA\nquit', 'AAAA AAAA', 'AA-_', 42, null, undefined, ['AAAA']]) expect(isState(bad), String(bad)).toBe(false)
  })

  // A larger state from the helper would exceed the frame limit, and the app kills a helper that sends one.
  it('matches the helper’s own limit', () => {
    const source = readFileSync(new URL('../native/host/main.cpp', import.meta.url), 'utf8')
    const limit = /constexpr size_t kMaxStateChars = ([\d *]+);/.exec(source)?.[1]
    expect(limit && limit.split('*').reduce((product, factor) => product * Number(factor), 1)).toBe(MAX_STATE_CHARS)
  })
})

describe('FrameReader with a plugin state', () => {
  it('reads a state event larger than an audio block', () => {
    const body = Buffer.from(JSON.stringify({ event: 'state', inst: 1, state: 'A'.repeat(MAX_STATE_CHARS) }))
    const head = Buffer.alloc(5)
    head.writeUInt32LE(body.length + 1, 0)
    head[4] = 1
    const frames = new FrameReader().push(Buffer.concat([head, body]))
    expect(frames).toHaveLength(1)
    expect(JSON.parse(frames[0].body.toString('utf8')).state).toHaveLength(MAX_STATE_CHARS)
  })
})

describe('RestoreWatch', () => {
  // AIR Studio Instrument Collection, through the helper: `restored` arrives at once, but `getstate` still reads its
  // empty `<none>` preset for about a second while the saved preset loads, then the given state byte for byte.
  const saved = 'U0FWRUQ='
  const loading = 'Tk9ORQ=='
  const edited = 'RURJVA=='

  it('keeps the given state while the plugin still reads another one', () => {
    const watch = new RestoreWatch(saved)
    expect(watch.read(loading, 0)).toEqual({ state: saved, pending: true })
    watch.restored(true, 100)
    expect(watch.read(loading, 1100)).toEqual({ state: saved, pending: true })
    expect(watch.read(null, 1200)).toEqual({ state: saved, pending: true })
  })

  it('settles when the plugin reads back the given state, and passes later edits on', () => {
    const watch = new RestoreWatch(saved)
    watch.restored(true, 100)
    expect(watch.read(loading, 1100)).toEqual({ state: saved, pending: true })
    expect(watch.read(saved, 1600)).toEqual({ state: saved, pending: false })
    expect(watch.read(edited, 1700)).toEqual({ state: edited, pending: false })
  })

  it('gives up waiting a while after the restore, for plugins that never read back the same bytes', () => {
    const watch = new RestoreWatch(saved)
    watch.restored(true, 100)
    expect(watch.read(edited, 100 + RESTORE_SETTLE_MS - 1).pending).toBe(true)
    expect(watch.read(edited, 100 + RESTORE_SETTLE_MS)).toEqual({ state: edited, pending: false })
  })

  it('does not hold a refused restore or an instance opened without a state', () => {
    const refused = new RestoreWatch(saved)
    refused.restored(false, 100)
    expect(refused.read(loading, 200)).toEqual({ state: loading, pending: false })
    expect(new RestoreWatch(undefined).read(loading, 0)).toEqual({ state: loading, pending: false })
  })
})
