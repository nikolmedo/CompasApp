const { app, BrowserWindow, session, shell } = require('electron')
const path = require('node:path')

const isDev = process.argv.includes('--dev')
const DEV_URL = 'http://localhost:5183'
// The renderer needs MIDI (and SysEx for device identity) and nothing else.
const ALLOWED = new Set(['midi', 'midiSysex'])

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
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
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
