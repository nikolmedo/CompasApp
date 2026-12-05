const { app, BrowserWindow, ipcMain, net, session, shell } = require('electron')
const path = require('node:path')
const { registerMidi } = require('./midi.cjs')
const { registerPlugins } = require('./plugins.cjs')
const { registerSounds } = require('./sounds.cjs')

// A packaged build never talks to a dev server, whatever flag it is launched with.
const isDev = !app.isPackaged && process.argv.includes('--dev')
const DEV_URL = 'http://localhost:5183'
// The renderer needs MIDI (and SysEx for device identity) and nothing else.
const ALLOWED = new Set(['midi', 'midiSysex'])
// The app's only network traffic is about its own updates. On Windows, electron-updater reads the release feed of
// the repository named under `build.publish` in package.json and downloads the installer in the background. On macOS,
// where it cannot install an unsigned app, the latest release is read here and the user downloads the disk image.
// Keep RELEASES_API in step with src/core/update.ts, which reads the response.
const RELEASES_API = 'https://api.github.com/repos/nikolmedo/CompasApp/releases/latest'
const RELEASE_TIMEOUT_MS = 10_000

function isAppUrl(url) {
  return isDev ? url.startsWith(DEV_URL) : url.startsWith('file://')
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 1040,
    minHeight: 700,
    backgroundColor: '#141518',
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'icon.png'),
    // The loop scheduler runs on a renderer timer: throttling it while the window is hidden drops notes.
    webPreferences: {
      contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false, preload: path.join(__dirname, 'preload.cjs'),
    },
  })
  // External links open in the system browser; the window never navigates away.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    if (!isAppUrl(url)) event.preventDefault()
  })
  if (isDev) win.loadURL(DEV_URL)
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'))
}

function fromApp(event) {
  return isAppUrl(event.senderFrame?.url ?? '')
}

// Only the NSIS install on Windows can replace itself. Loaded lazily so development runs never touch electron-updater.
const canSelfUpdate = app.isPackaged && process.platform === 'win32'
let updater = null

function sendUpdateEvent(payload) {
  for (const win of BrowserWindow.getAllWindows()) win.webContents.send('updates:event', payload)
}

function getUpdater() {
  if (updater || !canSelfUpdate) return updater
  updater = require('electron-updater').autoUpdater
  updater.autoDownload = true
  // A download the user never restarts for is installed the next time the app quits.
  updater.autoInstallOnAppQuit = true
  updater.logger = null
  updater.on('checking-for-update', () => sendUpdateEvent({ type: 'checking' }))
  updater.on('update-available', (info) => sendUpdateEvent({ type: 'available', version: info.version }))
  updater.on('update-not-available', () => sendUpdateEvent({ type: 'not-available' }))
  updater.on('download-progress', (progress) => sendUpdateEvent({ type: 'progress', percent: progress.percent }))
  updater.on('update-downloaded', (info) => sendUpdateEvent({ type: 'downloaded', version: info.version }))
  // electron-updater rethrows 'error' when nothing listens, so this listener is required.
  updater.on('error', (err) => sendUpdateEvent({ type: 'error', message: err?.message ?? String(err), code: err?.code }))
  return updater
}

ipcMain.handle('updates:info', (event) => {
  if (!fromApp(event)) return null
  return { version: app.getVersion(), packaged: app.isPackaged, platform: process.platform, arch: process.arch, selfUpdate: canSelfUpdate }
})

// Results arrive as 'updates:event' messages. Failures are reported through the 'error' event, so the
// rejected promises are only silenced here, including the download that autoDownload starts.
// The renderer checks during a download only once it has gone quiet (needsCheck in src/core/update.ts), so a check
// cancels the download in flight and waits for it to settle before starting over.
let download = null
const CANCEL_WAIT_MS = 10_000

ipcMain.handle('updates:check', async (event) => {
  const instance = fromApp(event) ? getUpdater() : null
  if (!instance) return
  if (download) {
    // Bounded: a hung request that ignores the cancel must not hold this check, and the renderer with it, forever.
    download.token.cancel()
    await Promise.race([download.done, new Promise((resolve) => setTimeout(resolve, CANCEL_WAIT_MS))])
    download = null
  }
  try {
    const result = await instance.checkForUpdates()
    if (result?.downloadPromise) {
      const current = { token: result.cancellationToken, done: result.downloadPromise.catch(() => {}) }
      download = current
      void current.done.then(() => {
        if (download === current) download = null
      })
    }
  } catch {}
})

// Only ever called from the user's click: the app is a looper and may be in the middle of a take.
ipcMain.handle('updates:install', (event) => {
  if (!fromApp(event) || !updater) return
  try {
    updater.quitAndInstall(true, true)
  } catch (err) {
    sendUpdateEvent({ type: 'error', message: err instanceof Error ? err.message : String(err) })
  }
})

// Fetched here rather than in the renderer so the page's CSP keeps it offline. Errors come back as values:
// being offline is routine and must not surface as an unhandled rejection.
ipcMain.handle('updates:latest', async (event) => {
  if (!fromApp(event)) return { ok: false, error: 'forbidden' }
  try {
    const res = await net.fetch(RELEASES_API, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Compas' },
      signal: AbortSignal.timeout(RELEASE_TIMEOUT_MS),
    })
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` }
    return { ok: true, release: await res.json() }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
})

registerMidi(fromApp)
registerPlugins(fromApp)
registerSounds(fromApp)

// Windows MIDI ports are exclusive, so a second instance could never open them: focus the first one instead.
const gotLock = app.requestSingleInstanceLock()
if (!gotLock) app.quit()
else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0]
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.focus()
  })
}

app.whenReady().then(() => {
  if (!gotLock) return
  const ses = session.defaultSession
  ses.setPermissionRequestHandler((wc, permission, callback) => {
    callback(ALLOWED.has(permission) && isAppUrl(wc.getURL()))
  })
  ses.setPermissionCheckHandler((_wc, permission, origin) => {
    if (!ALLOWED.has(permission)) return false
    return isDev ? origin.startsWith(DEV_URL) : origin.startsWith('file://')
  })
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
