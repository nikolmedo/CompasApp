// Finding VST3 plugins and talking to compas-vst-host, the helper process that loads them.
// No Electron imports: main.cjs, the tests and native/test/smoke.cjs all use this module.
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const SCAN_TIMEOUT_MS = 20_000
const MAX_FOLDER_DEPTH = 4
const CLASS_ID = /^[0-9A-F]{32}$/

/** Where VST3 installers put plugins on each platform. */
function defaultFolders(platform, home) {
  if (platform === 'win32') return ['C:\\Program Files\\Common Files\\VST3']
  if (platform === 'darwin') return ['/Library/Audio/Plug-Ins/VST3', path.posix.join(home, 'Library/Audio/Plug-Ins/VST3')]
  return [path.posix.join(home, '.vst3'), '/usr/lib/vst3', '/usr/local/lib/vst3']
}

/**
 * Every VST3 module under `folder`: single-file `.vst3` DLLs and `.vst3` bundle folders, whose insides are not
 * searched. Vendor subfolders are followed a few levels down; links and unreadable folders are skipped.
 */
function findModules(folder, fsImpl = fs) {
  const found = []
  const walk = (dir, depth) => {
    let entries
    try {
      entries = fsImpl.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      const isModule = entry.name.toLowerCase().endsWith('.vst3')
      if (isModule && (entry.isFile() || entry.isDirectory())) found.push(full)
      else if (entry.isDirectory() && depth < MAX_FOLDER_DEPTH) walk(full, depth + 1)
    }
  }
  walk(folder, 1)
  return found.sort()
}

/** The most frames one render may ask for: the helper, main and the renderer all keep to it. */
const MAX_RENDER_FRAMES = 4096
/**
 * The longest plugin state, in base64 characters (about 3 MB of state), that main passes between the helper and the
 * renderer. The renderer keeps states in local storage and in song files; a plugin that stores samples in its state
 * would fill them, so a larger state is not kept and that plugin opens with its default sound.
 */
const MAX_STATE_CHARS = 4 * 1024 * 1024
/** Longer than any reply the helper sends (the largest is a state event); a longer length means a broken stream. */
const MAX_FRAME_BYTES = MAX_STATE_CHARS + 64 * 1024

/** Splits the helper's stdout into frames: uint32 length, one type byte, payload. */
class FrameReader {
  constructor() {
    this.pending = Buffer.alloc(0)
  }

  push(chunk) {
    this.pending = this.pending.length ? Buffer.concat([this.pending, chunk]) : chunk
    const frames = []
    let offset = 0
    while (this.pending.length - offset >= 5) {
      const length = this.pending.readUInt32LE(offset)
      if (length < 1 || length > MAX_FRAME_BYTES) throw new Error(`bad frame length ${length} from the plugin host`)
      if (this.pending.length - offset < 4 + length) break
      frames.push({ type: this.pending[offset + 4], body: this.pending.subarray(offset + 5, offset + 4 + length) })
      offset += 4 + length
    }
    this.pending = this.pending.subarray(offset)
    return frames
  }
}

/** One audio frame from the helper as plain values: the instance, its first sample's frame and the two channels. */
function readAudio(body) {
  const inst = body.readUInt32LE(0)
  const frames = body.readUInt32LE(4)
  if (frames < 1 || frames > MAX_RENDER_FRAMES || body.length !== 16 + frames * 8) throw new Error('malformed audio from the plugin host')
  const frame = Number(body.readBigInt64LE(8))
  // Copied out so the channels own aligned memory and can be posted on.
  const samples = new Float32Array(frames * 2)
  for (let i = 0; i < frames * 2; i++) samples[i] = body.readFloatLE(16 + i * 4)
  return { inst, frame, left: samples.subarray(0, frames), right: samples.subarray(frames) }
}

/** The classes in a scan reply that are usable: a well-formed id and a name. */
function parseClasses(json) {
  if (!json || !Array.isArray(json.classes)) return []
  return json.classes
    .filter((item) => item && typeof item.id === 'string' && CLASS_ID.test(item.id) && typeof item.name === 'string' && item.name)
    .map((item) => ({
      id: item.id,
      name: item.name.slice(0, 80),
      vendor: typeof item.vendor === 'string' ? item.vendor.slice(0, 80) : '',
      subCategories: typeof item.subCategories === 'string' ? item.subCategories : '',
    }))
}

/** VST3 instruments say so in their sub-categories ("Instrument|Synth"); effects do not. */
const isInstrument = (info) => info.subCategories.split('|').includes('Instrument')

/** Loads one module in a short-lived helper, so a plugin that crashes or hangs while scanning only fails itself. */
function scanModule(exe, modulePath, timeoutMs = SCAN_TIMEOUT_MS) {
  return new Promise((resolve) => {
    let child
    try {
      child = spawn(exe, ['--scan'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
    } catch (err) {
      resolve({ error: err instanceof Error ? err.message : String(err) })
      return
    }
    const reader = new FrameReader()
    let reply = null
    const timer = setTimeout(() => child.kill(), timeoutMs)
    child.stdout.on('data', (chunk) => {
      try {
        for (const frame of reader.push(chunk)) if (frame.type === 1) reply = JSON.parse(frame.body.toString('utf8'))
      } catch {
        child.kill()
      }
    })
    child.on('error', (err) => {
      clearTimeout(timer)
      resolve({ error: err.message })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (reply && !reply.error) resolve({ classes: parseClasses(reply) })
      else resolve({ error: reply?.error ?? `the plugin host stopped (${code ?? 'killed'})` })
    })
    child.stdin.on('error', () => {})
    child.stdin.end(modulePath + '\n')
  })
}

/**
 * The cache entry for a module is reused while its file or folder keeps the same size and modification time,
 * so only new or updated plugins are loaded on a rescan.
 */
function moduleStamp(modulePath, fsImpl = fs) {
  try {
    const stat = fsImpl.statSync(modulePath)
    return `${stat.size}:${Math.round(stat.mtimeMs)}`
  } catch {
    return null
  }
}

/**
 * Scans every module in `folders`, reusing `cache` (path -> { stamp, classes } or { stamp, error }).
 * Returns the new cache and the instruments found, each with the folder it came from. A module that failed is
 * skipped until it changes, unless `retryFailed` asks for another try (the user's "Search again": a failure may
 * have been passing, such as a slow first load or a licence prompt).
 */
async function scanFolders(folders, cache, scan, fsImpl = fs, { retryFailed = false } = {}) {
  const next = {}
  const plugins = []
  const seen = new Set()
  for (const folder of folders) {
    for (const modulePath of findModules(folder, fsImpl)) {
      const stamp = moduleStamp(modulePath, fsImpl)
      if (!stamp) continue
      const cached = cache[modulePath]
      const reuse = cached && cached.stamp === stamp && !(retryFailed && cached.error)
      const entry = reuse ? cached : { stamp, ...(await scan(modulePath)) }
      next[modulePath] = entry
      for (const info of entry.classes ?? []) {
        if (!isInstrument(info) || seen.has(info.id)) continue
        seen.add(info.id)
        plugins.push({ ...info, path: modulePath, folder })
      }
    }
  }
  plugins.sort((a, b) => a.name.localeCompare(b.name))
  return { cache: next, plugins }
}

/**
 * The long-running helper that plays loaded plugins. Commands are lines on its stdin; replies arrive through
 * `onEvent(json)` and `onAudio({ inst, frame, left, right })`. `onExit(code)` reports a crash or a stop.
 */
class HostProcess {
  constructor(exe, { onEvent, onAudio, onExit, onLog } = {}) {
    this.reader = new FrameReader()
    this.child = spawn(exe, ['--serve'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    this.alive = true
    this.child.stdout.on('data', (chunk) => {
      let frames
      try {
        frames = this.reader.push(chunk)
      } catch {
        this.kill()
        return
      }
      for (const frame of frames) {
        if (frame.type === 1) {
          try {
            onEvent?.(JSON.parse(frame.body.toString('utf8')))
          } catch {}
        } else if (frame.type === 2) {
          let audio
          try {
            audio = readAudio(frame.body)
          } catch {
            // The helper runs third-party code: a malformed block ends it rather than the app.
            this.kill()
            return
          }
          onAudio?.(audio)
        }
      }
    })
    // Plugins print to stderr (the helper points their stdout there too). Kept short so a chatty plugin cannot grow it.
    this.child.stderr.on('data', (chunk) => onLog?.(chunk.toString('utf8').slice(0, 2000)))
    this.child.stdin.on('error', () => {})
    // A helper that cannot start (missing, blocked by antivirus or Gatekeeper) may report only 'error', never 'exit'.
    const stopped = (code) => {
      if (!this.alive) return
      this.alive = false
      onExit?.(code)
    }
    this.child.on('error', () => stopped(null))
    this.child.on('exit', (code) => stopped(code))
  }

  send(line) {
    if (this.alive && !/[\r\n]/.test(line)) this.child.stdin.write(line + '\n')
  }

  /**
   * Asks the helper to unload its plugins and exit, and kills it when it is still running after `graceMs`: a plugin
   * that hangs on unload must not outlive the app (an update replaces the helper's file on quit).
   */
  quit(graceMs = 2000) {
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

/**
 * Counts helper crashes per plugin being loaded when the helper died. A plugin that keeps crashing it on load would
 * otherwise respawn the helper on every note; past `limit` crashes it is not opened again until the next rescan.
 */
class CrashGuard {
  constructor(limit = 2) {
    this.limit = limit
    this.counts = new Map()
  }

  crashed(ids) {
    for (const id of new Set(ids)) this.counts.set(id, (this.counts.get(id) ?? 0) + 1)
  }

  blocked(id) {
    return (this.counts.get(id) ?? 0) >= this.limit
  }

  clear() {
    this.counts.clear()
  }
}

/** How long after a restore lands a plugin may read back other states before they count as its own sound. */
const RESTORE_SETTLE_MS = 15_000

/**
 * An instance opened from a saved state. Some plugins take `setstate` at once but load the sound it names in the
 * background: AIR's Studio Instrument Collection answers `restored` and then reads back its empty `<none>` preset for
 * about a second, and raises no `changed` once the preset is in. A state read meanwhile is not the layer's sound, and
 * kept it would replace the saved one. So until the plugin reads back the state it was given, or `RESTORE_SETTLE_MS`
 * after the restore, a read is pending and the given state stands in for it.
 */
class RestoreWatch {
  constructor(state) {
    this.state = state
    this.at = null
    this.settled = !state
  }

  restored(ok, now) {
    if (!ok) this.settled = true
    else this.at ??= now
  }

  /** What a state read from the plugin means: the state to keep, and whether the plugin may still be loading. */
  read(state, now) {
    if (this.settled) return { state, pending: false }
    if (state === this.state || (this.at !== null && now - this.at >= RESTORE_SETTLE_MS)) {
      this.settled = true
      return { state, pending: false }
    }
    return { state: this.state, pending: true }
  }
}

const finite = (value, min, max) => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/

/** A plugin state as the helper writes it and main forwards it: non-empty base64, within the size limit. */
const isState = (value) =>
  typeof value === 'string' && value.length > 0 && value.length <= MAX_STATE_CHARS && value.length % 4 === 0 && BASE64.test(value)

/** Turns a message from the renderer's audio stream into one helper command for its own instance, or nothing. */
function commandFor(inst, message) {
  if (!message || typeof message !== 'object') return null
  // The tempo is the helper's own, shared by its instances; plugins read it for tempo-synced effects and arps.
  if (message.t === 'tempo') return finite(message.bpm, 20, 400) ? `tempo ${message.bpm.toFixed(3)}` : null
  if (message.t === 'params') return `params ${inst}`
  const frame = Math.round(message.frame)
  if (!finite(frame, 0, Number.MAX_SAFE_INTEGER)) return null
  switch (message.t) {
    case 'render':
      return finite(message.frames, 1, MAX_RENDER_FRAMES) ? `render ${inst} ${frame} ${Math.round(message.frames)}` : null
    case 'note': {
      if (!finite(message.pitch, 0, 127) || !finite(message.velocity, 0, 1)) return null
      return `note ${inst} ${frame} ${message.on ? 'on' : 'off'} ${Math.round(message.pitch)} ${message.velocity.toFixed(4)}`
    }
    case 'cc':
      return finite(message.controller, 0, 129) && finite(message.value, 0, 1)
        ? `cc ${inst} ${frame} ${Math.round(message.controller)} ${message.value.toFixed(5)}`
        : null
    case 'alloff':
      return `alloff ${inst} ${frame}`
    case 'param':
      return isParamId(message.id) && finite(message.value, 0, 1) ? `param ${inst} ${frame} ${message.id} ${message.value.toFixed(6)}` : null
    default:
      return null
  }
}

/** A VST3 ParamID: an unsigned 32-bit integer. */
const isParamId = (value) => Number.isInteger(value) && value >= 0 && value <= 0xffffffff

/** Most parameters handed to the page, as the helper's own cap: a large sampler has thousands. */
const MAX_PARAMS = 512
/** Longest plugin text handed to the page, in characters, as the helper's own cap. */
const MAX_PARAM_TEXT = 64
const MAX_STEPS = 1e6

const text = (value) => (typeof value === 'string' ? Array.from(value).slice(0, MAX_PARAM_TEXT).join('') : '')
const unit = (value) => (typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0)

function paramEntry(raw) {
  if (!raw || typeof raw !== 'object' || !isParamId(raw.id)) return null
  return {
    id: raw.id,
    title: text(raw.title),
    shortTitle: text(raw.shortTitle),
    units: text(raw.units),
    steps: Number.isInteger(raw.steps) ? Math.min(MAX_STEPS, Math.max(0, raw.steps)) : 0,
    default: unit(raw.default),
    value: unit(raw.value),
    text: text(raw.text),
    automate: raw.automate === true,
    hidden: raw.hidden === true,
    readOnly: raw.readOnly === true,
    program: raw.program === true,
    list: raw.list === true,
    bypass: raw.bypass === true,
  }
}

/**
 * A helper event about parameters (`params`, `param`, `paramsChanged`) as the page receives it, or null for any other
 * event and a malformed one. The helper runs third-party code, so only known fields of known types reach the page:
 * strings cut short, numbers clamped, flags as booleans, the list capped.
 */
function paramEvent(event) {
  if (!event || typeof event !== 'object' || !Number.isInteger(event.inst)) return null
  const { inst } = event
  switch (event.event) {
    case 'params': {
      if (!Array.isArray(event.params)) return null
      const params = event.params.slice(0, MAX_PARAMS).map(paramEntry).filter(Boolean)
      const count = Number.isInteger(event.count) && event.count >= 0 ? event.count : params.length
      return { type: 'params', inst, program: typeof event.program === 'string' ? text(event.program) : null, count, params }
    }
    case 'param':
      return isParamId(event.id) ? { type: 'param', inst, id: event.id, value: unit(event.value), text: text(event.text) } : null
    case 'paramsChanged':
      return { type: 'paramsChanged', inst }
    default:
      return null
  }
}

module.exports = { MAX_RENDER_FRAMES, MAX_STATE_CHARS, isState, commandFor, paramEvent, finite, defaultFolders, findModules, FrameReader, readAudio, parseClasses, isInstrument, scanModule, moduleStamp, scanFolders, HostProcess, CrashGuard, RestoreWatch, RESTORE_SETTLE_MS }
