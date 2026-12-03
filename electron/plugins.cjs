// VST3 instruments for the renderer. The renderer names plugins by class id only: folders, module paths and the
// helper's commands stay in this process, which checks every number it forwards.
const { app, dialog, ipcMain, MessageChannelMain, BrowserWindow } = require('electron')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { commandFor, CrashGuard, defaultFolders, finite, MAX_RENDER_FRAMES, scanFolders, scanModule, HostProcess } = require('./vst.cjs')

const CLASS_ID = /^[0-9A-F]{32}$/
const LOAD_TIMEOUT_MS = 30_000
const MAX_INSTANCES = 32

function helperPath() {
  const exe = process.platform === 'win32' ? 'compas-vst-host.exe' : 'compas-vst-host'
  const candidates = app.isPackaged
    ? [path.join(process.resourcesPath, 'vst-host', exe)]
    : [path.join(__dirname, '..', 'native', 'build', 'Release', exe), path.join(__dirname, '..', 'native', 'build', exe)]
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? null
}

const settingsFile = () => path.join(app.getPath('userData'), 'plugins.json')

function readSettings() {
  try {
    const saved = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'))
    return {
      folder: typeof saved.folder === 'string' && saved.folder ? saved.folder : null,
      cache: saved.cache && typeof saved.cache === 'object' && !Array.isArray(saved.cache) ? saved.cache : {},
    }
  } catch {
    return { folder: null, cache: {} }
  }
}

function writeSettings(settings) {
  try {
    fs.writeFileSync(settingsFile(), JSON.stringify(settings))
  } catch {}
}

let settings = null
let plugins = []
let scanning = null
const crashes = new CrashGuard(2)

function snapshot() {
  return {
    available: helperPath() !== null,
    folder: settings.folder,
    plugins: plugins.map(({ id, name, vendor }) => ({ id, name, vendor })),
  }
}

/**
 * One scan at a time; a request during a scan gets that scan's result. An explicit Search again (`retry`) also
 * rescans modules that failed before and gives plugins that crashed the helper another chance.
 */
function rescan({ retry = false } = {}) {
  if (scanning) return scanning
  if (retry) crashes.clear()
  scanning = (async () => {
    const exe = helperPath()
    if (!exe) {
      plugins = []
      return snapshot()
    }
    const folders = [...defaultFolders(process.platform, os.homedir())]
    if (settings.folder && !folders.includes(settings.folder)) folders.push(settings.folder)
    const result = await scanFolders(folders, settings.cache, (modulePath) => scanModule(exe, modulePath), fs, { retryFailed: retry })
    settings.cache = result.cache
    plugins = result.plugins
    writeSettings(settings)
    return snapshot()
  })().finally(() => {
    scanning = null
  })
  return scanning
}

// ---- The serve helper ---------------------------------------------------------------------------------------

let host = null
let nextInst = 1
/** inst -> { id, port, sender, waiting } */
const instances = new Map()

function broadcast(payload) {
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send('plugins:event', payload)
}

function dropInstance(inst) {
  const entry = instances.get(inst)
  if (!entry) return
  instances.delete(inst)
  entry.waiting?.({ error: 'closed' })
  entry.port?.close()
}

function getHost() {
  if (host?.alive) return host
  const exe = helperPath()
  if (!exe) return null
  const started = new HostProcess(exe, {
    onEvent: (event) => {
      const entry = instances.get(event.inst)
      if (!entry) return
      if (event.event === 'loaded' && entry.waiting) {
        entry.waiting({ name: String(event.name ?? ''), editor: event.editor === true })
        entry.waiting = null
      } else if (event.event === 'error' && entry.waiting) {
        entry.waiting({ error: String(event.message ?? 'error') })
        entry.waiting = null
      }
    },
    onAudio: ({ inst, frame, left, right }) => {
      const entry = instances.get(inst)
      entry?.port?.postMessage({ frame, left, right })
    },
    // A plugin crashed the helper: every instance is gone. The renderer opens them again on the next note.
    onExit: () => {
      if (host !== started) return
      host = null
      crashes.crashed([...instances.values()].filter((entry) => entry.waiting).map((entry) => entry.id))
      for (const inst of [...instances.keys()]) dropInstance(inst)
      broadcast({ type: 'stopped' })
    },
  })
  host = started
  return host
}

async function open(event, id, sampleRate, maxBlock) {
  if (typeof id !== 'string' || !CLASS_ID.test(id) || !finite(sampleRate, 8000, 384000) || !finite(maxBlock, 64, MAX_RENDER_FRAMES)) {
    return { error: 'bad request' }
  }
  if (instances.size >= MAX_INSTANCES) return { error: 'too many plugins' }
  const plugin = plugins.find((item) => item.id === id)
  if (!plugin) return { error: 'not installed' }
  if (crashes.blocked(id)) return { error: 'crashed' }
  const helper = getHost()
  if (!helper) return { error: 'host unavailable' }
  const inst = nextInst++
  const entry = { id, port: null, sender: event.sender, waiting: null }
  instances.set(inst, entry)
  let timer = null
  const reply = await new Promise((resolve) => {
    entry.waiting = resolve
    helper.send(`load ${inst} ${Math.round(sampleRate)} ${Math.round(maxBlock)} ${id} ${plugin.path}`)
    // Loads run on the helper's main thread, so a plugin that hangs there holds up every later load and editor:
    // the helper is restarted and the plugin counts as having crashed it.
    timer = setTimeout(() => {
      if (entry.waiting !== resolve) return
      entry.waiting = null
      crashes.crashed([id])
      resolve({ error: 'timed out' })
      helper.kill()
    }, LOAD_TIMEOUT_MS)
  })
  clearTimeout(timer)
  if (reply.error || instances.get(inst) !== entry) {
    helper.send(`unload ${inst}`)
    instances.delete(inst)
    return { error: reply.error ?? 'closed' }
  }
  const { port1, port2 } = new MessageChannelMain()
  entry.port = port1
  port1.on('message', ({ data }) => {
    const line = commandFor(inst, data)
    if (line) host?.send(line)
  })
  port1.start()
  event.sender.postMessage('plugins:port', { inst }, [port2])
  // The window going away takes its plugins with it.
  event.sender.once('destroyed', () => close(inst))
  return { inst, name: reply.name, editor: reply.editor }
}

function close(inst) {
  if (!instances.has(inst)) return
  dropInstance(inst)
  host?.send(`unload ${inst}`)
}

function ownInstance(event, inst) {
  return Number.isInteger(inst) && instances.get(inst)?.sender === event.sender
}

/** Registers the IPC handlers. `fromApp` is main.cjs's check that a request comes from the app's own page. */
function registerPlugins(fromApp) {
  settings = readSettings()
  ipcMain.handle('plugins:list', async (event) => {
    if (!fromApp(event)) return null
    if (scanning) return scanning
    if (plugins.length) return snapshot()
    return rescan()
  })
  ipcMain.handle('plugins:rescan', (event) => (fromApp(event) ? rescan({ retry: true }) : null))
  ipcMain.handle('plugins:chooseFolder', async (event) => {
    if (!fromApp(event)) return null
    const win = BrowserWindow.fromWebContents(event.sender)
    const choice = await dialog.showOpenDialog(win, { properties: ['openDirectory'], defaultPath: settings.folder ?? undefined })
    if (choice.canceled || !choice.filePaths[0]) return snapshot()
    settings.folder = choice.filePaths[0]
    writeSettings(settings)
    return rescan()
  })
  ipcMain.handle('plugins:clearFolder', (event) => {
    if (!fromApp(event)) return null
    settings.folder = null
    writeSettings(settings)
    return rescan()
  })
  ipcMain.handle('plugins:open', (event, id, sampleRate, maxBlock) => (fromApp(event) ? open(event, id, sampleRate, maxBlock) : { error: 'forbidden' }))
  ipcMain.handle('plugins:close', (event, inst) => {
    if (fromApp(event) && ownInstance(event, inst)) close(inst)
  })
  ipcMain.handle('plugins:editor', (event, inst) => {
    if (fromApp(event) && ownInstance(event, inst)) host?.send(`editor ${inst}`)
  })
  // Hold the quit until the helper is gone, so no plugin process is left behind.
  let released = false
  app.on('will-quit', (event) => {
    if (released || !host?.alive) return
    event.preventDefault()
    released = true
    void host.quit().then(() => app.quit())
  })
}

module.exports = { registerPlugins }
