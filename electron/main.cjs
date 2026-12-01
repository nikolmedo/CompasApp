const { app, BrowserWindow, ipcMain, net, session, shell } = require('electron')
const path = require('node:path')

const isDev = process.argv.includes('--dev')
const DEV_URL = 'http://localhost:5183'
// The renderer needs MIDI (and SysEx for device identity) and nothing else.
const ALLOWED = new Set(['midi', 'midiSysex'])
// The only network request the app makes: the latest published release, to offer updates.
// Keep in step with RELEASES_API in src/core/update.ts, which reads the response.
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
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: path.join(__dirname, 'preload.cjs') },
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

ipcMain.handle('updates:info', (event) => {
  if (!fromApp(event)) return null
  return { version: app.getVersion(), packaged: app.isPackaged, platform: process.platform, arch: process.arch }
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

app.whenReady().then(() => {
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
